#!/usr/bin/env python3
"""Zero-dependency HTTP + WebSocket server for HOOPS DUEL 1v1 online multiplayer."""

import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import random
import socket
import string
import struct
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

ROOMS = {}          # code -> {"clients": [ws1, ws2], "rematch": set()}
QUICK_QUEUE = []    # list of waiting ws connections
CLIENT_ROOM = {}    # ws -> (code, slot)
CLIENT_NAME = {}    # ws -> display name


def clean_name(raw_name, fallback):
    s = "".join(ch for ch in str(raw_name or "") if ch.isalnum() or ch in " _-").strip()
    return s[:14].upper() if s else fallback


def get_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def make_room_code():
    while True:
        code = "".join(random.choices(string.ascii_uppercase + "23456789", k=4))
        if code not in ROOMS:
            return code


def encode_ws_frame(text: str) -> bytes:
    payload = text.encode("utf-8")
    length = len(payload)
    if length < 126:
        header = struct.pack("!BB", 0x81, length)
    elif length < 65536:
        header = struct.pack("!BBH", 0x81, 126, length)
    else:
        header = struct.pack("!BBQ", 0x81, 127, length)
    return header + payload


async def read_ws_frame(reader: asyncio.StreamReader):
    try:
        hdr = await reader.readexactly(2)
    except asyncio.IncompleteReadError:
        return None, None
    b1, b2 = hdr[0], hdr[1]
    opcode = b1 & 0x0F
    masked = (b2 & 0x80) != 0
    length = b2 & 0x7F

    if length == 126:
        ext = await reader.readexactly(2)
        length = struct.unpack("!H", ext)[0]
    elif length == 127:
        ext = await reader.readexactly(8)
        length = struct.unpack("!Q", ext)[0]

    mask_key = await reader.readexactly(4) if masked else b""
    payload = await reader.readexactly(length) if length > 0 else b""
    if masked:
        payload = bytes(payload[i] ^ mask_key[i % 4] for i in range(length))

    return opcode, payload


async def send_ws_json(writer: asyncio.StreamWriter, data: dict):
    if writer.is_closing():
        return
    try:
        writer.write(encode_ws_frame(json.dumps(data)))
        await writer.drain()
    except Exception:
        pass


async def leave_current_room(writer):
    if writer in QUICK_QUEUE:
        QUICK_QUEUE.remove(writer)
    info = CLIENT_ROOM.pop(writer, None)
    if not info:
        return
    code, _ = info
    room = ROOMS.get(code)
    if not room:
        return
    room["clients"] = [c for c in room["clients"] if c is not writer]
    room["rematch"].discard(writer)
    for peer in room["clients"]:
        await send_ws_json(peer, {"type": "peer_left"})
    if not room["clients"]:
        ROOMS.pop(code, None)


async def start_room_match(code: str):
    room = ROOMS.get(code)
    if not room or len(room["clients"]) < 2:
        return
    room["rematch"].clear()
    c1, c2 = room["clients"][0], room["clients"][1]
    p1_name = CLIENT_NAME.get(c1, "PLAYER 1")
    p2_name = CLIENT_NAME.get(c2, "PLAYER 2")
    await send_ws_json(c1, {"type": "match_start", "code": code, "slot": 1, "p1Name": p1_name, "p2Name": p2_name})
    await send_ws_json(c2, {"type": "match_start", "code": code, "slot": 2, "p1Name": p1_name, "p2Name": p2_name})


async def handle_ws_message(writer: asyncio.StreamWriter, raw: str):
    try:
        msg = json.loads(raw)
    except json.JSONDecodeError:
        return

    mtype = msg.get("type")

    if mtype == "ping":
        await send_ws_json(writer, {"type": "pong", "t": msg.get("t", 0)})
        return

    if mtype == "create_room":
        await leave_current_room(writer)
        CLIENT_NAME[writer] = clean_name(msg.get("name"), "PLAYER 1")
        code = make_room_code()
        ROOMS[code] = {"clients": [writer], "rematch": set()}
        CLIENT_ROOM[writer] = (code, 1)
        await send_ws_json(writer, {"type": "room_created", "code": code, "slot": 1})

    elif mtype == "join_room":
        code = str(msg.get("code", "")).strip().upper()
        room = ROOMS.get(code)
        if not room:
            await send_ws_json(writer, {"type": "error", "message": f"Room {code} not found."})
            return
        if len(room["clients"]) >= 2:
            await send_ws_json(writer, {"type": "error", "message": f"Room {code} is full."})
            return
        await leave_current_room(writer)
        CLIENT_NAME[writer] = clean_name(msg.get("name"), "PLAYER 2")
        room["clients"].append(writer)
        CLIENT_ROOM[writer] = (code, 2)
        await start_room_match(code)

    elif mtype == "quick_match":
        await leave_current_room(writer)
        CLIENT_NAME[writer] = clean_name(msg.get("name"), "PLAYER")
        # Clean closed writers from queue
        QUICK_QUEUE[:] = [w for w in QUICK_QUEUE if not w.is_closing()]
        if QUICK_QUEUE:
            partner = QUICK_QUEUE.pop(0)
            code = make_room_code()
            ROOMS[code] = {"clients": [partner, writer], "rematch": set()}
            CLIENT_ROOM[partner] = (code, 1)
            CLIENT_ROOM[writer] = (code, 2)
            await start_room_match(code)
        else:
            QUICK_QUEUE.append(writer)
            await send_ws_json(writer, {"type": "waiting_quick"})

    elif mtype == "rematch":
        info = CLIENT_ROOM.get(writer)
        if not info:
            return
        code, _ = info
        room = ROOMS.get(code)
        if not room:
            return
        room["rematch"].add(writer)
        if len(room["rematch"]) >= 2 and len(room["clients"]) >= 2:
            await start_room_match(code)
        else:
            for peer in room["clients"]:
                if peer is not writer:
                    await send_ws_json(peer, {"type": "rematch_ready"})

    elif mtype in (
        "shot",
        "charge_start",
        "charge_stop",
        "score_sync",
        "clock_sync",
        "match_over",
        "rtc_offer",
        "rtc_answer",
        "rtc_ice",
    ):
        info = CLIENT_ROOM.get(writer)
        if not info:
            return
        code, _ = info
        room = ROOMS.get(code)
        if not room:
            return
        for peer in room["clients"]:
            if peer is not writer:
                await send_ws_json(peer, msg)


async def handle_client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    # Disable Nagle's algorithm for instant low-latency shot/WebSocket frames
    sock = writer.get_extra_info("socket")
    if sock is not None:
        try:
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except Exception:
            pass

    try:
        raw_req = await reader.readuntil(b"\r\n\r\n")
    except Exception:
        writer.close()
        return

    lines = raw_req.decode("utf-8", errors="replace").split("\r\n")
    if not lines:
        writer.close()
        return

    parts = lines[0].split(" ")
    if len(parts) < 2:
        writer.close()
        return
    method, path = parts[0], parts[1].split("?")[0]

    headers = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()

    # WebSocket upgrade
    if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
        key = headers.get("sec-websocket-key", "")
        accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        resp = (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        )
        writer.write(resp.encode())
        await writer.drain()

        try:
            while True:
                opcode, payload = await read_ws_frame(reader)
                if opcode is None or opcode == 0x8:
                    break
                if opcode == 0x9:  # ping -> pong
                    writer.write(struct.pack("!BB", 0x8A, len(payload)) + payload)
                    await writer.drain()
                elif opcode == 0x1:
                    await handle_ws_message(writer, payload.decode("utf-8", errors="replace"))
        except Exception:
            pass
        finally:
            await leave_current_room(writer)
            CLIENT_NAME.pop(writer, None)
            writer.close()
        return

    # Health & server info endpoints
    if path == "/health":
        body = b'{"ok":true}'
        writer.write(
            f"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode()
            + (body if method == "GET" else b"")
        )
        await writer.drain()
        writer.close()
        return

    if path == "/api/info":
        port = int(os.environ.get("PORT", "8765"))
        info_bytes = json.dumps({"lanIp": get_lan_ip(), "port": port}).encode()
        writer.write(
            f"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-cache\r\nContent-Length: {len(info_bytes)}\r\nConnection: close\r\n\r\n".encode()
            + (info_bytes if method == "GET" else b"")
        )
        await writer.drain()
        writer.close()
        return

    # Static HTTP file serving
    if method not in ("GET", "HEAD"):
        writer.write(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n")
        await writer.drain()
        writer.close()
        return

    rel = "index.html" if path == "/" else path.lstrip("/")
    target = (ROOT_DIR / rel).resolve()
    if not str(target).startswith(str(ROOT_DIR)) or not target.is_file():
        writer.write(b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found")
        await writer.drain()
        writer.close()
        return

    ctype, _ = mimetypes.guess_type(str(target))
    ctype = ctype or "application/octet-stream"
    body = target.read_bytes()
    header = (
        f"HTTP/1.1 200 OK\r\n"
        f"Content-Type: {ctype}\r\n"
        f"Content-Length: {len(body)}\r\n"
        f"Cache-Control: no-cache\r\n"
        f"Connection: close\r\n\r\n"
    ).encode()
    writer.write(header)
    if method == "GET":
        writer.write(body)
    await writer.drain()
    writer.close()


async def main():
    port = int(os.environ.get("PORT", "8765"))
    lan_ip = get_lan_ip()
    server = await asyncio.start_server(handle_client, "0.0.0.0", port)
    print(f"HOOPS DUEL server listening on http://localhost:{port} (LAN/Mobile: http://{lan_ip}:{port})")
    async with server:
        await server.serve_forever()
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
