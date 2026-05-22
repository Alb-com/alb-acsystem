import smtplib
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from app.config import SMTP_EMAIL, SMTP_PASSWORD, SMTP_HOST, SMTP_PORT


def send_verification_email(to_email: str, code: str, name: str = ""):
    """Envía código de verificación por email."""
    if not SMTP_EMAIL or not SMTP_PASSWORD:
        print(f"[EMAIL] (disabled) Would send code {code} to {to_email}")
        return False

    subject = "ALB-ACS | Código de verificación"

    html = f"""
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:480px;margin:0 auto;background:#1d2124;color:#eee;padding:30px;border-radius:12px;">
        <div style="text-align:center;margin-bottom:24px;">
            <h1 style="color:#00f0d4;font-size:1.4rem;margin:0;">ALB-Access Control System</h1>
        </div>
        <p>Hola{' ' + name if name else ''},</p>
        <p>Tu código de verificación es:</p>
        <div style="text-align:center;margin:24px 0;">
            <span style="font-family:monospace;font-size:2.2rem;letter-spacing:0.3em;color:#00f0d4;background:#141620;padding:14px 28px;border-radius:8px;border:1px solid rgba(0,240,212,0.3);">
                {code}
            </span>
        </div>
        <p style="color:rgba(255,255,255,0.5);font-size:0.85rem;">Este código expira en 10 minutos. Si no has solicitado este código, ignora este email.</p>
        <hr style="border:none;border-top:1px solid rgba(255,255,255,0.1);margin:20px 0;">
        <p style="color:rgba(255,255,255,0.25);font-size:0.75rem;text-align:center;">ALB-ACS v1.0 | Sistema de control de acceso</p>
    </div>
    """

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"ALB-ACS <{SMTP_EMAIL}>"
    msg["To"] = to_email
    msg.attach(MIMEText(f"Tu código de verificación ALB-ACS: {code}", "plain"))
    msg.attach(MIMEText(html, "html"))

    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as server:
            server.starttls()
            server.login(SMTP_EMAIL, SMTP_PASSWORD)
            server.sendmail(SMTP_EMAIL, to_email, msg.as_string())
        print(f"[EMAIL] Código enviado a {to_email}")
        return True
    except Exception as e:
        print(f"[EMAIL] Error: {e}")
        return False
