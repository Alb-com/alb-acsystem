import json
import os
import random
import string
from datetime import datetime
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, UploadFile, File, Form
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.config import (
    TOPIC_NEW_USER, TOPIC_VERIFICATION, TOPIC_ACCESS,
    TOPIC_HARDWARE, TOPIC_ALERTS, TOPIC_CAMERA,
)
from app import database as db
from app import mqtt_client as mqtt
from app import face_service as face
from app import telegram_bot as telegram
from app import email_service as email


# ── WebSocket manager ────────────────────────────────

class ConnectionManager:
    def __init__(self):
        self.connections: list[WebSocket] = []

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.connections.append(ws)

    def disconnect(self, ws: WebSocket):
        self.connections.remove(ws)

    async def broadcast(self, message: dict):
        dead = []
        for ws in self.connections:
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.connections.remove(ws)


manager = ConnectionManager()

ADMIN_EMAIL = "albertcomaas@gmail.com"


# ── MQTT → WebSocket bridge ──────────────────────────

def mqtt_to_ws(topic: str, payload):
    """Reenvía mensajes MQTT a todos los clientes WebSocket."""
    import asyncio
    message = {"topic": topic, "data": payload, "timestamp": datetime.now().isoformat()}
    try:
        loop = asyncio.get_event_loop()
        if loop.is_running():
            asyncio.ensure_future(manager.broadcast(message))
        else:
            loop.run_until_complete(manager.broadcast(message))
    except RuntimeError:
        pass


# ── App lifecycle ─────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    db.init_db()
    face.init_faces_dir()
    telegram.init_bot()
    mqtt.connect()

    # Ensure admin user exists
    admin = db.get_user_by_email(ADMIN_EMAIL)
    if not admin:
        admin_id = db.create_user("Albert", "Comas", ADMIN_EMAIL, "000000")
        db.verify_user(ADMIN_EMAIL, "000000")
        db.set_admin(admin_id, True)
        print(f"[SERVER] Admin user created: {ADMIN_EMAIL}")
    else:
        if not admin.get("is_admin"):
            db.set_admin(admin["id"], True)

    # Suscribir a tópicos y reenviar a WebSocket
    for topic in [TOPIC_ACCESS, TOPIC_NEW_USER, TOPIC_HARDWARE, TOPIC_CAMERA]:
        mqtt.subscribe(topic, mqtt_to_ws)

    # Handler Telegram para alertas
    mqtt.subscribe(TOPIC_ALERTS, telegram.on_telegram_alert)

    print("[SERVER] Alb-Access Control System running")
    yield

    # Shutdown
    mqtt.disconnect()
    print("[SERVER] Shutting down")


app = FastAPI(title="Alb-Access Control System", lifespan=lifespan)
app.mount("/static", StaticFiles(directory="static"), name="static")


# ── Pydantic models ──────────────────────────────────

class RegisterRequest(BaseModel):
    name: str
    surname: str
    email: str


class VerifyRequest(BaseModel):
    email: str
    code: str


class UpdatePhraseRequest(BaseModel):
    user_id: int
    phrase: str


class ResendCodeRequest(BaseModel):
    email: str


# ── Routes: Dashboard ────────────────────────────────

@app.get("/")
async def root():
    return FileResponse("static/index.html")


# ── Routes: Users ────────────────────────────────────

@app.post("/api/users/register")
async def register_user(req: RegisterRequest):
    """Registra un nuevo usuario y envía código de verificación."""
    existing = db.get_user_by_email(req.email)
    if existing:
        raise HTTPException(400, "El email ya está registrado. Si ya tienes cuenta, usa Login.")

    code = "".join(random.choices(string.digits, k=6))
    user_id = db.create_user(req.name, req.surname, req.email, code)

    mqtt.publish(TOPIC_VERIFICATION, {
        "user_id": user_id,
        "email": req.email,
        "code": code,
    })

    telegram.notify_verification_code(req.email, code)
    email.send_verification_email(req.email, code, req.name)

    return {"status": "ok", "user_id": user_id, "message": "Código de verificación enviado a tu correo"}


@app.post("/api/users/verify")
async def verify_user(req: VerifyRequest):
    """Verifica usuario con el código recibido."""
    success = db.verify_user(req.email, req.code)
    if not success:
        raise HTTPException(400, "Código incorrecto o email no encontrado")
    return {"status": "ok", "message": "Usuario verificado. Ya puedes registrar tu cara."}


@app.post("/api/users/resend-code")
async def resend_code(req: ResendCodeRequest):
    """Reenvía código de verificación al usuario existente."""
    user = db.get_user_by_email(req.email)
    if not user:
        raise HTTPException(404, "Email no encontrado. Crea una cuenta primero.")

    code = "".join(random.choices(string.digits, k=6))
    conn = db.get_db()
    conn.execute("UPDATE users SET verify_code = ?, verified = 1 WHERE id = ?", (code, user["id"]))
    conn.commit()
    conn.close()

    telegram.notify_verification_code(req.email, code)
    email.send_verification_email(req.email, code, user["name"])
    return {"status": "ok", "message": "Código reenviado a tu correo"}


@app.post("/api/users/capture-face")
async def capture_face(file: UploadFile = File(...), email: str = Form(...), descriptor: str = Form(...)):
    """Registra cara: guarda imagen + descriptor facial (de face-api.js)."""
    user = db.get_user_by_email(email)
    if not user:
        raise HTTPException(404, "Usuario no encontrado")
    if not user["verified"]:
        raise HTTPException(400, "Usuario no verificado. Verifica tu codigo primero.")

    img_bytes = await file.read()
    os.makedirs(os.path.join("data/faces", str(user["id"])), exist_ok=True)
    filepath = os.path.join("data/faces", str(user["id"]), "face.jpg")
    with open(filepath, "wb") as f:
        f.write(img_bytes)

    desc_path = os.path.join("data/faces", str(user["id"]), "descriptor.json")
    with open(desc_path, "w") as f:
        f.write(descriptor)

    db.mark_face_registered(user["id"])

    mqtt.publish(TOPIC_NEW_USER, {
        "user_id": user["id"],
        "name": user["name"],
        "surname": user["surname"],
        "email": user["email"],
        "timestamp": datetime.now().isoformat(),
    })
    telegram.notify_new_user(user["name"], user["surname"], user["email"])

    return {"status": "ok", "message": f"Cara registrada para {user['name']} {user['surname']}"}


@app.get("/api/users")
async def list_users():
    """Lista todos los usuarios registrados."""
    return db.get_all_users()


@app.get("/api/users/{user_id}")
async def get_user(user_id: int):
    """Obtiene perfil de un usuario."""
    user = db.get_user_by_id(user_id)
    if not user:
        raise HTTPException(404, "Usuario no encontrado")
    return user


@app.post("/api/users/update-phrase")
async def update_phrase(req: UpdatePhraseRequest):
    """Actualiza la frase del usuario."""
    db.update_user_phrase(req.user_id, req.phrase)
    return {"status": "ok"}


@app.delete("/api/users/{user_id}")
async def delete_user(user_id: int):
    """Elimina un usuario y sus datos faciales."""
    user = db.get_user_by_id(user_id)
    if not user:
        raise HTTPException(404, "Usuario no encontrado")
    if user.get("is_admin"):
        raise HTTPException(403, "No se puede eliminar al administrador")

    # Eliminar datos faciales
    import shutil
    face_dir = os.path.join("data/faces", str(user_id))
    if os.path.exists(face_dir):
        shutil.rmtree(face_dir)

    # Eliminar foto de perfil
    profile_photo = f"static/profiles/{user_id}.jpg"
    if os.path.exists(profile_photo):
        os.remove(profile_photo)

    # Eliminar de la DB
    db.delete_user(user_id)

    return {"status": "ok", "message": f"Usuario {user['name']} {user['surname']} eliminado"}


@app.post("/api/users/{user_id}/photo")
async def upload_profile_photo(user_id: int, file: UploadFile = File(...)):
    """Sube foto de perfil."""
    user = db.get_user_by_id(user_id)
    if not user:
        raise HTTPException(404, "Usuario no encontrado")

    os.makedirs("static/profiles", exist_ok=True)
    filepath = f"static/profiles/{user_id}.jpg"
    img_bytes = await file.read()
    with open(filepath, "wb") as f:
        f.write(img_bytes)

    db.update_user_photo(user_id, f"/static/profiles/{user_id}.jpg")
    return {"status": "ok", "path": f"/static/profiles/{user_id}.jpg"}


@app.post("/api/users/check-email")
async def check_email(req: ResendCodeRequest):
    """Comprueba si un email ya está registrado."""
    user = db.get_user_by_email(req.email)
    if user:
        return {"exists": True, "user_id": user["id"], "name": user["name"], "surname": user["surname"]}
    return {"exists": False}


# ── Routes: Access ────────────────────────────────────

@app.post("/api/access/recognize")
async def recognize(descriptor: str = Form(...)):
    """Reconoce cara comparando descriptor facial con los guardados."""
    import numpy as np

    try:
        input_desc = np.array(json.loads(descriptor), dtype=np.float64)
    except Exception:
        raise HTTPException(400, "Descriptor facial invalido")

    best_user_id = None
    best_distance = 1.0
    faces_dir = "data/faces"

    if not os.path.exists(faces_dir):
        os.makedirs(faces_dir, exist_ok=True)

    for user_dir in os.listdir(faces_dir):
        desc_path = os.path.join(faces_dir, user_dir, "descriptor.json")
        if not os.path.exists(desc_path):
            continue
        try:
            with open(desc_path) as f:
                saved_desc = np.array(json.loads(f.read()), dtype=np.float64)
            distance = float(np.linalg.norm(input_desc - saved_desc))
            if distance < best_distance:
                best_distance = distance
                best_user_id = int(user_dir)
        except Exception:
            continue

    if best_user_id and best_distance < 0.6:
        user = db.get_user_by_id(best_user_id)
        name = f"{user['name']} {user['surname']}" if user else "Desconocido"
        status = "granted"
        db.log_access(best_user_id, name, status, "face")

        payload = {
            "status": status,
            "user_id": best_user_id,
            "name": name,
            "email": user["email"] if user else "",
            "is_admin": bool(user.get("is_admin", 0)) if user else False,
            "distance": round(best_distance, 4),
            "timestamp": datetime.now().isoformat(),
        }
        mqtt.publish(TOPIC_ACCESS, payload)
        mqtt.publish(TOPIC_HARDWARE, {
            "led": "green",
            "name": name,
            "datetime": datetime.now().strftime("%d/%m/%Y %H:%M:%S"),
        })
        telegram.notify_access(name, status)
        return payload
    else:
        status = "denied"
        db.log_access(None, "Desconocido", status, "face")

        payload = {
            "status": status,
            "name": "Desconocido",
            "distance": round(best_distance, 4),
            "message": "Cara no reconocida",
            "timestamp": datetime.now().isoformat(),
        }
        mqtt.publish(TOPIC_ACCESS, payload)
        mqtt.publish(TOPIC_HARDWARE, {
            "led": "red",
            "name": "Desconocido",
            "datetime": datetime.now().strftime("%d/%m/%Y %H:%M:%S"),
        })
        telegram.notify_access("Desconocido", status)
        return payload


@app.post("/api/access/simulate")
async def simulate_access(granted: bool = True):
    """Simula un acceso para pruebas (sin cámara)."""
    status = "granted" if granted else "denied"
    name = "Usuario Simulado"
    db.log_access(None, name, status, "simulation")

    payload = {
        "status": status,
        "name": name,
        "message": "Acceso simulado",
        "timestamp": datetime.now().isoformat(),
    }
    mqtt.publish(TOPIC_ACCESS, payload)
    mqtt.publish(TOPIC_HARDWARE, {
        "led": "green" if granted else "red",
        "name": name,
        "datetime": datetime.now().strftime("%d/%m/%Y %H:%M:%S"),
    })
    return payload


@app.get("/api/access/history")
async def access_history(limit: int = 50):
    """Devuelve historial de accesos."""
    return db.get_access_history(limit)


# ── Routes: Telegram logs ───────────────────────────

@app.get("/api/telegram/logs")
async def telegram_logs(limit: int = 100):
    """Devuelve logs de Telegram."""
    return db.get_telegram_logs(limit)


# ── WebSocket ─────────────────────────────────────────

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await manager.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(ws)
