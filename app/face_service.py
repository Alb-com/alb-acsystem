import os
from app.config import FACES_DIR


def init_faces_dir():
    """Crea el directorio de caras si no existe."""
    os.makedirs(FACES_DIR, exist_ok=True)
