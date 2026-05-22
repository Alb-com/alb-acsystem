"""
Access Control System — Entry Point
Ejecuta: python run.py
"""
import uvicorn

if __name__ == "__main__":
    print("=" * 50)
    print("  ACCESS CONTROL SYSTEM")
    print("  Dashboard: http://localhost:8000")
    print("  API docs:  http://localhost:8000/docs")
    print("=" * 50)

    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=8000,
        reload=True,
    )
