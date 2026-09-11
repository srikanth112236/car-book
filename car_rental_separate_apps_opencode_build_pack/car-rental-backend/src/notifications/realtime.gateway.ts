import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';

/**
 * Authenticated multi-role realtime WebSocket channel.
 * Rooms: superadmin, support, partner:<id>, company:<companyId>, user:<userId>, customer:<phone>
 */
@WebSocketGateway({ cors: { origin: true, credentials: true }, namespace: 'realtime' })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(private jwt: JwtService, private config: ConfigService) {}

  async handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string) ??
        (client.handshake.headers.authorization as string)?.replace('Bearer ', '');

      if (!token) {
        this.logger.warn(`socket ${client.id} connected without token - disconnecting`);
        client.disconnect(true);
        return;
      }

      let payload: any;
      try {
        payload = await this.jwt.verifyAsync(token, {
          secret: this.config.get<string>('app.jwtAccessSecret'),
        });
      } catch (err: any) {
        this.logger.warn(`socket ${client.id} invalid token: ${err.message} - disconnecting`);
        client.disconnect(true);
        return;
      }

      (client.data as any).user = payload;

      // Join Role-specific socket rooms strictly based on verified JWT
      if (payload.isPlatformSuperAdmin || payload.role === 'SUPERADMIN' || payload.email === 'admin@platform.local') {
        await client.join('superadmin');
      }
      if (payload.role === 'SALES_PARTNER') {
        await client.join(`partner:${payload.sub}`);
        await client.join('partner');
      }
      if (payload.role === 'SUPPORT_ENGINEER') {
        await client.join('support');
      }
      if (payload.companyId) {
        await client.join(`company:${payload.companyId}`);
      }
      if (payload.sub) {
        await client.join(`user:${payload.sub}`);
      }

      // Customer room: only allow if phone is verified from JWT payload or client user is admin
      const customerPhone = client.handshake.query?.phone as string;
      if (customerPhone) {
        const userPhone = payload.phone?.replace(/[^\d+]/g, '');
        const queryPhone = customerPhone.replace(/[^\d+]/g, '');
        const isSelf = userPhone && queryPhone && userPhone.endsWith(queryPhone.slice(-10));
        const isAdmin = payload.isPlatformSuperAdmin || payload.role === 'TENANT_ADMIN' || payload.role === 'SUPPORT_ENGINEER';
        if (isSelf || isAdmin) {
          await client.join(`customer:${customerPhone}`);
        } else {
          this.logger.warn(`socket ${client.id} denied unauthorized join to customer:${customerPhone}`);
        }
      } else if (payload.phone) {
        await client.join(`customer:${payload.phone}`);
      }

      this.logger.log(`socket ${client.id} joined rooms for ${payload.sub || payload.email}`);
    } catch (err: any) {
      this.logger.warn(`socket ${client.id} connection warning: ${err.message}`);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`socket ${client.id} disconnected`);
  }

  emitToCompany(companyId: string, event: string, data: any) {
    try {
      this.server?.to(`company:${companyId}`).emit(event, data);
    } catch {
      /* ignore */
    }
  }

  emitToUser(userId: string, event: string, data: any) {
    try {
      this.server?.to(`user:${userId}`).emit(event, data);
    } catch {
      /* ignore */
    }
  }

  emitToSuperadmin(event: string, data: any) {
    try {
      this.server?.to('superadmin').emit(event, data);
    } catch {
      /* ignore */
    }
  }

  emitToSupport(event: string, data: any) {
    try {
      this.server?.to('support').emit(event, data);
    } catch {
      /* ignore */
    }
  }

  emitToPartner(partnerId: string, event: string, data: any) {
    try {
      this.server?.to(`partner:${partnerId}`).emit(event, data);
      this.server?.to('partner').emit(event, data);
    } catch {
      /* ignore */
    }
  }

  emitToCustomer(phone: string, event: string, data: any) {
    try {
      this.server?.to(`customer:${phone}`).emit(event, data);
    } catch {
      /* ignore */
    }
  }

  broadcastAll(event: string, data: any) {
    try {
      this.server?.emit(event, data);
    } catch {
      /* ignore */
    }
  }
}

