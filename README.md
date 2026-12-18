# HOOPS DUEL — 1v1 Shooting Arena

Browser-based 1v1 pure basketball shooting duel with procedural Web Audio synth music & SFX, mobile multi-touch controls, and low-latency online multiplayer (WebRTC P2P + WebSocket fallback).

## Run Locally
```bash
python3 server.py
```
Open `http://localhost:8765` on your PC (or `http://<your-lan-ip>:8765` on your phone).

## Free Deploy to Render
1. Push this folder to a GitHub repository.
2. On [Render](https://render.com), click **New + -> Web Service** (or **New + -> Blueprint** using `render.yaml`).
3. Set:
   - **Runtime**: `Python 3`
   - **Build Command**: `true`
   - **Start Command**: `python3 server.py`
   - **Health Check Path**: `/health`
   - **Instance Type**: `Free`
4. Open your `https://<app>.onrender.com` URL, click **1v1 Online Multiplayer -> Create Private Room**, and send the **Copy Link** (`?room=CODE`) to your friend!
