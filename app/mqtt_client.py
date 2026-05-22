import json
import paho.mqtt.client as mqtt
from app.config import MQTT_BROKER, MQTT_PORT

client = mqtt.Client(client_id="access_control_server", protocol=mqtt.MQTTv311)

_message_handlers: dict[str, list] = {}


def on_connect(c, userdata, flags, rc):
    status = "OK" if rc == 0 else f"ERROR code={rc}"
    print(f"[MQTT] Connected to {MQTT_BROKER}:{MQTT_PORT} - {status}")
    # Re-subscribe on reconnect
    for topic in list(_message_handlers.keys()):
        c.subscribe(topic)


def on_message(c, userdata, msg):
    topic = msg.topic
    try:
        payload = json.loads(msg.payload.decode())
    except (json.JSONDecodeError, UnicodeDecodeError):
        payload = msg.payload.decode()
    print(f"[MQTT] << {topic}: {payload}")
    # Dispatch to registered handlers
    for pattern, handlers in _message_handlers.items():
        if mqtt.topic_matches_sub(pattern, topic):
            for handler in handlers:
                handler(topic, payload)


client.on_connect = on_connect
client.on_message = on_message


def connect():
    """Conecta al broker y arranca el loop en background."""
    try:
        client.connect(MQTT_BROKER, MQTT_PORT, keepalive=60)
        client.loop_start()
        print(f"[MQTT] Connecting to {MQTT_BROKER}:{MQTT_PORT}...")
    except Exception as e:
        print(f"[MQTT] Connection failed: {e}")
        print("[MQTT] Make sure Mosquitto is running!")


def disconnect():
    client.loop_stop()
    client.disconnect()


def publish(topic: str, payload: dict | str):
    """Publica mensaje JSON en un topico."""
    if isinstance(payload, dict):
        payload = json.dumps(payload, ensure_ascii=True)
    result = client.publish(topic, payload)
    try:
        print(f"[MQTT] >> {topic}: {payload.encode('ascii', 'replace').decode()}")
    except Exception:
        print(f"[MQTT] >> {topic}: (published)")
    return result


def subscribe(topic: str, handler=None):
    """Suscribe a un tópico con handler opcional."""
    client.subscribe(topic)
    if handler:
        if topic not in _message_handlers:
            _message_handlers[topic] = []
        _message_handlers[topic].append(handler)
