import { DurableObject } from "cloudflare:workers";

export class WalkieRoom extends DurableObject {
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("WebSocket required", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: crypto.randomUUID(), room: null, name: null });
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, raw) {
    let msg;
    try { msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)); }
    catch { ws.send(JSON.stringify({ type: "error", message: "پیام نامعتبر" })); return; }

    const data = ws.deserializeAttachment() || {};
    const peers = () => this.ctx.getWebSockets().map(socket => ({
      ws: socket, data: socket.deserializeAttachment() || {}
    }));
    const send = (socket, payload) => {
      try { socket.send(JSON.stringify(payload)); } catch {}
    };
    const broadcast = (room, payload, except) => {
      for (const peer of peers()) {
        if (peer.ws !== except && peer.data.room === room) send(peer.ws, payload);
      }
    };

    if (msg.type === "join") {
      if (data.room) return;
      const name = typeof msg.name === "string" ? msg.name.trim().slice(0, 24) : "";
      const room = typeof msg.room === "string" ? msg.room.trim().slice(0, 32) : "";
      if (!name || !room) return send(ws, { type: "error", message: "نام و کانال الزامی است" });
      const members = peers().filter(peer => peer.data.room === room);
      if (members.length >= 32) return send(ws, { type: "error", message: "ظرفیت کانال تکمیل است" });
      const id = data.id || crypto.randomUUID();
      ws.serializeAttachment({ id, room, name });
      send(ws, { type: "joined", id, room, peers: members.map(p => ({ id: p.data.id, name: p.data.name })) });
      broadcast(room, { type: "peer-joined", id, name }, ws);
      return;
    }

    if (!data.room) return send(ws, { type: "error", message: "ابتدا وارد کانال شوید" });
    if (msg.type === "leave") {
      broadcast(data.room, { type: "peer-left", id: data.id }, ws);
      ws.close(1000, "left");
      return;
    }
    if (msg.type === "talking") {
      broadcast(data.room, { type: "talking", id: data.id, value: !!msg.value }, ws);
      return;
    }
    if (["offer", "answer", "candidate"].includes(msg.type)) {
      const target = peers().find(p => p.data.id === msg.to && p.data.room === data.room);
      if (target) send(target.ws, { ...msg, from: data.id, name: data.name });
    }
  }

  webSocketClose(ws) {
    const data = ws.deserializeAttachment() || {};
    if (!data.room) return;
    for (const peer of this.ctx.getWebSockets()) {
      if (peer === ws) continue;
      const other = peer.deserializeAttachment() || {};
      if (other.room === data.room) {
        try { peer.send(JSON.stringify({ type: "peer-left", id: data.id })); } catch {}
      }
    }
  }

  webSocketError(ws) {
    try { ws.close(1011, "socket error"); } catch {}
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") {
      return Response.json({
        ok: true,
        service: "aghil-walkie-talkie-signal",
        transport: "websocket",
        signaling: "ready"
      });
    }
    if (url.pathname === "/signal") {
      const id = env.ROOMS.idFromName("global");
      return env.ROOMS.get(id).fetch(request);
    }
    return new Response("Aghil Walkie-Talkie signaling server. Use /healthz or /signal.", {
      headers: { "content-type": "text/plain; charset=utf-8" }
    });
  }
};
