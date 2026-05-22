import asyncio
import json
from telegram import Bot
from telegram.error import TelegramError
from app.config import TELEGRAM_TOKEN, TELEGRAM_CHAT_ID


bot: Bot | None = None


def init_bot():
    """Inicializa el bot de Telegram."""
    global bot
    if TELEGRAM_TOKEN:
        bot = Bot(token=TELEGRAM_TOKEN)
        print("[TELEGRAM] Bot initialized")
    else:
        print("[TELEGRAM] No token configured — notifications disabled")


async def send_message(text: str, chat_id: str = None):
    """Envía un mensaje de texto al chat configurado."""
    from app import database as db
    if not bot:
        print(f"[TELEGRAM] (disabled) Would send: {text}")
        db.log_telegram("out", f"(disabled) {text}")
        return
    target = chat_id or TELEGRAM_CHAT_ID
    if not target:
        print("[TELEGRAM] No chat_id configured")
        return
    try:
        await bot.send_message(chat_id=target, text=text, parse_mode="HTML")
        db.log_telegram("out", text)
    except TelegramError as e:
        print(f"[TELEGRAM] Error sending message: {e}")
        db.log_telegram("error", f"Error: {e} | Message: {text}")


def send_message_sync(text: str, chat_id: str = None):
    """Wrapper síncrono para enviar mensajes (usado desde callbacks MQTT)."""
    try:
        loop = asyncio.get_event_loop()
        if loop.is_running():
            asyncio.ensure_future(send_message(text, chat_id))
        else:
            loop.run_until_complete(send_message(text, chat_id))
    except RuntimeError:
        asyncio.run(send_message(text, chat_id))


# ── Mensajes predefinidos ─────────────────────────────

def _now():
    from datetime import datetime
    return datetime.now().strftime("%d/%m/%Y %H:%M:%S")


def notify_new_user(name: str, surname: str, email: str):
    """Notifica registro de nuevo usuario."""
    text = (
        "🆕 <b>Nuevo usuario registrado</b>\n"
        f"👤 {name} {surname}\n"
        f"📧 {email}\n"
        f"🕐 {_now()}"
    )
    send_message_sync(text)


def notify_verification_code(email: str, code: str):
    """Envía código de verificación."""
    text = (
        "🔐 <b>Código de verificación</b>\n"
        f"📧 {email}\n"
        f"🔑 Código: <code>{code}</code>\n"
        f"🕐 {_now()}"
    )
    send_message_sync(text)


def notify_access(name: str, status: str, method: str = "face"):
    """Notifica intento de acceso."""
    if status == "granted":
        emoji = "✅"
        estado = "CONCEDIDO"
    else:
        emoji = "🚫"
        estado = "DENEGADO"

    text = (
        f"{emoji} <b>Acceso {estado}</b>\n"
        f"👤 {name}\n"
        f"📋 Método: {method}\n"
        f"🕐 {_now()}"
    )
    send_message_sync(text)


def notify_alert(message: str):
    """Envía alerta genérica."""
    text = f"⚠️ <b>Alerta</b>\n{message}"
    send_message_sync(text)


# ── Handler MQTT para alertas ─────────────────────────

def on_telegram_alert(topic: str, payload):
    """Handler para el tópico alertas/telegram."""
    if isinstance(payload, dict):
        msg = payload.get("message", json.dumps(payload))
    else:
        msg = str(payload)
    notify_alert(msg)
