import {
  ConnectedSocket,
  MessageBody,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';

@WebSocketGateway({
  // Socket.IO conserva el identificador privado y el último offset recibido.
  connectionStateRecovery: { maxDisconnectionDuration: 120_000, skipMiddlewares: false },
  namespace: '/notifications',
  path: '/kpi_notification/socket.io',
  cors: {
    origin: [
      'https://justicecompany-ec.com',
      'https://www.justicecompany-ec.com',
      'http://localhost:5173',
    ],
    credentials: true,
  },
})
export class NotificationsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer() server: Server;

  afterInit(server: Server) {
    server.use(async (client: Socket, next) => {
      try {
        const token = String(client.handshake.auth?.token || '').trim();
        if (!token) throw new Error('missing-token');
        const response = await fetch(
          (process.env.SECURITY_SERVICE_URL || 'http://127.0.0.1:3015/kpi_security').replace(/\/$/, '') + '/users/session/validate',
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(5000),
          },
        );
        if (response.status === 401 || response.status === 403) return next(new Error('unauthorized'));
        if (!response.ok) throw new Error('session-service-unavailable');
        const payload = (await response.json()) as { user?: Record<string, unknown> };
        const previous = client.data.authUser;
        if (!payload.user?.userId || (client.recovered && previous?.userId !== payload.user.userId)) {
          return next(new Error('unauthorized'));
        }
        client.data.authUser = payload.user;
        next();
      } catch {
        next(new Error('session-service-unavailable'));
      }
    });
  }

  handleConnection(client: Socket) {
    const user = (client.data.authUser ?? {}) as Record<string, unknown>;
    const recipients = [user.userId, user.nameUser, user.email]
      .map((item) => String(item || '').trim())
      .filter(Boolean);
    if (recipients.length) {
      for (const recipient of recipients) {
        client.join(`recipient:${recipient}`);
      }
    }
    client.join('broadcast');
  }

  handleDisconnect(_client: Socket) {
    // no-op
  }

  emitNotification(payload: Record<string, unknown>, recipients: string[] = []) {
    if (recipients.length) {
      const emitted = new Set<string>();
      for (const recipient of recipients) {
        const room = `recipient:${recipient}`;
        if (emitted.has(room)) continue;
        emitted.add(room);
        this.server.to(room).emit('notification:new', payload);
      }
      return;
    }
    this.server.to('broadcast').emit('notification:new', payload);
  }

  /**
   * Senal transitoria de cambio de datos, para que las pantallas abiertas se
   * refresquen solas.
   *
   * Va por un evento distinto de `notification:new` a proposito: no es una
   * notificacion del usuario, no se persiste y no debe aparecer en la campana.
   * Solo la escuchan las vistas que quieran recargarse.
   */
  emitDataChanged(payload: Record<string, unknown>) {
    this.server.to('broadcast').emit('data:changed', payload);
  }

  @SubscribeMessage('notification:ping')
  handlePing(
    @ConnectedSocket() client: Socket,
    @MessageBody() _payload: Record<string, unknown>,
  ) {
    client.emit('notification:pong', { ok: true, ts: new Date().toISOString() });
  }
}
