import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Server, Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import { RedisService } from '../redis/redis.service';
import { TenantLifecycleService } from '../common/lifecycle/tenant-lifecycle.service';
import { onTenantCacheInvalidated } from '../common/security/tenant-cache';
import { accessTokenFromCookie } from '../auth/auth-cookies';
import { isPlatformAccount, normalizeRole } from '../common/auth/roles';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { RealtimeMetricsService } from '../common/metrics/realtime-metrics.service';
import { allowedCorsOrigins, isCorsOriginAllowed } from '../common/security/cors-origin';

/**
 * Socket.IO CORS follows the same explicit allow-list as the HTTP API.
 * Evaluated per handshake so ConfigModule/dotenv has already populated WEB_URL.
 */
function socketOriginAllowed(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) {
  if (!origin) return callback(null, true);
  const isProduction = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const allowed = allowedCorsOrigins({
    webUrl: process.env.WEB_URL || '',
    extraOrigins: process.env.CORS_EXTRA_ORIGINS || '',
    isProduction,
  });
  callback(null, isCorsOriginAllowed(origin, allowed, isProduction));
}

/**
 * Authenticated multi-role realtime WebSocket channel.
 * Rooms: superadmin, support, partner:<id>, company:<companyId>, user:<userId>, customer:<phone>, seller:<sellerId>
 */
@WebSocketGateway({ cors: { origin: socketOriginAllowed, credentials: true }, namespace: 'realtime' })
export class RealtimeGateway implements OnModuleInit, OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(RealtimeGateway.name);
  private pubClient?: Redis;
  private subClient?: Redis;
  private unsubscribeTenantInvalidation?: () => void;

  constructor(
    private jwt: JwtService,
    private config: ConfigService,
    private redis: RedisService,
    private lifecycle: TenantLifecycleService,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Driver.name) private readonly drivers: Model<DriverDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    private readonly realtimeMetrics: RealtimeMetricsService,
  ) {}

  onModuleInit() {
    this.unsubscribeTenantInvalidation = onTenantCacheInvalidated((companyId) => {
      const payload = {
        companyId: companyId || null,
        at: new Date().toISOString(),
      };
      if (companyId) {
        this.emitToTenant(companyId, 'entitlements:changed', payload);
      } else {
        this.emitToAllTenants('entitlements:changed', payload);
      }
    });
  }

  async afterInit(server: Server) {
    if (!this.redis.ready) {
      this.logger.warn('Socket.IO Redis adapter disabled: Redis is not ready (single-instance mode)');
      return;
    }
    try {
      const options = this.redis.connectionOptions();
      this.pubClient = new Redis(options);
      this.subClient = this.pubClient.duplicate();
      server.adapter(createAdapter(this.pubClient, this.subClient));
      this.logger.log('Socket.IO Redis adapter enabled');
    } catch (err: any) {
      this.logger.warn(`Socket.IO Redis adapter failed: ${err.message}`);
    }
  }

  async onModuleDestroy() {
    this.unsubscribeTenantInvalidation?.();
    this.unsubscribeTenantInvalidation = undefined;
    await this.pubClient?.quit().catch(() => null);
    await this.subClient?.quit().catch(() => null);
  }

  async handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string) ??
        (client.handshake.headers.authorization as string)?.replace('Bearer ', '') ??
        accessTokenFromCookie(client.handshake as any);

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

      if (payload.companyId && !payload.isPlatformSuperAdmin) {
        const platformRole = isPlatformAccount(payload.companyId, payload.isPlatformSuperAdmin === true);
        if (!platformRole) {
          const decision = await this.lifecycle.evaluate(payload.companyId, {
            path: '/realtime',
          });
          if (!decision.allowed) {
            this.logger.warn(`socket ${client.id} blocked by tenant lifecycle`);
            client.disconnect(true);
            return;
          }
        }
      }

      // Re-validate the account on every handshake. A token alone must not keep
      // a suspended/deleted user connected, and a role change must take effect
      // the next time the socket reconnects.
      const account: any = await this.users
        .findById(payload.sub)
        .select('status tokenVersion companyId role phone branchIds allBranches driverId customerId')
        .lean();
      if (!account || account.status !== 'active') {
        this.logger.warn(`socket ${client.id} account inactive - disconnecting`);
        client.disconnect(true);
        return;
      }
      if (
        typeof payload.tv === 'number' &&
        typeof account.tokenVersion === 'number' &&
        payload.tv !== account.tokenVersion
      ) {
        this.logger.warn(`socket ${client.id} token revoked - disconnecting`);
        client.disconnect(true);
        return;
      }
      const effectiveRole = normalizeRole(account.role, payload.isPlatformSuperAdmin === true);

      // Resolve principal links for legacy tokens that predate driverId/customerId.
      let driverId = payload.driverId || account.driverId;
      let customerId = payload.customerId || account.customerId;
      if (effectiveRole === 'DRIVER' && !driverId) {
        const driver: any = await this.drivers.findOne({
          companyId: payload.companyId,
          status: { $ne: 'deleted' },
          $or: [
            { userId: String(payload.sub) },
            ...(payload.email ? [{ email: String(payload.email).toLowerCase() }] : []),
            ...(payload.phone ? [{ phone: payload.phone }] : []),
          ],
        }).select('_id').lean();
        driverId = driver?._id ? String(driver._id) : undefined;
      }
      if (effectiveRole === 'CUSTOMER' && !customerId) {
        const email = payload.email ? String(payload.email).toLowerCase() : '';
        let customer: any = await this.customers.findOne({
          companyId: payload.companyId,
          userId: String(payload.sub),
        }).select('_id').lean();
        if (!customer && email) {
          customer = await this.customers.findOne({
            companyId: payload.companyId,
            email,
          }).select('_id').lean();
        }
        if (!customer && payload.phone) {
          customer = await this.customers.findOne({
            companyId: payload.companyId,
            phone: payload.phone,
          }).select('_id').lean();
        }
        customerId = customer?._id ? String(customer._id) : undefined;
      }

      const isDriver = effectiveRole === 'DRIVER' || payload.isDriver === true || Boolean(driverId);
      const isCustomer = effectiveRole === 'CUSTOMER' || payload.isCustomer === true || Boolean(customerId);

      // Marketplace seller binding: JWT claim first, DB fallback for older tokens.
      let sellerId: string | undefined = payload.sellerId;
      if (!sellerId && (effectiveRole === 'VENDOR_ADMIN' || effectiveRole === 'VENDOR_STAFF')) {
        const sellerDoc: any = await this.users.db.collection('marketplace_sellers').findOne(
          { vendorUserIds: String(payload.sub) },
          { projection: { sellerId: 1 } },
        ).catch(() => null);
        sellerId = sellerDoc?.sellerId ? String(sellerDoc.sellerId) : undefined;
      }
      const isVendor = effectiveRole === 'VENDOR_ADMIN' || effectiveRole === 'VENDOR_STAFF' || Boolean(sellerId);

      payload.driverId = driverId;
      payload.customerId = customerId;
      payload.sellerId = sellerId;
      payload.isVendor = isVendor;
      payload.isDriver = isDriver;
      payload.isCustomer = isCustomer;
      (client.data as any).user = payload;
      client.on('realtime:ack', (ack: any) => this.realtimeMetrics.recordAck(ack || {}));

      // Join Role-specific socket rooms strictly based on verified JWT
      if (
        payload.isPlatformSuperAdmin ||
        (isPlatformAccount(payload.companyId, payload.isPlatformSuperAdmin === true) && effectiveRole === 'SUPERADMIN')
      ) {
        await client.join('superadmin');
      }
      if (isPlatformAccount(payload.companyId, payload.isPlatformSuperAdmin === true) && effectiveRole === 'SALES_PARTNER') {
        await client.join(`partner:${payload.sub}`);
        await client.join('partner');
      }
      if (isPlatformAccount(payload.companyId, payload.isPlatformSuperAdmin === true) && effectiveRole === 'SUPPORT_ENGINEER') {
        await client.join('support');
      }
      if (payload.companyId) {
        // Company/branch rooms are staff-only. Drivers and customers receive
        // only their own principal room, never another booking's stream.
        if (payload.allBranches === true && !isCustomer && !isDriver) {
          await client.join(`company:${payload.companyId}`);
        }
        if (!isCustomer && !isDriver) {
          // All tenant staff get plan/entitlement invalidation events, including
          // restricted branch staff who do not join the company-wide room.
          await client.join(`tenant:${payload.companyId}`);
          for (const branchId of payload.branchIds ?? []) {
            if (branchId) await client.join(`branch:${branchId}`);
          }
        }
      }
      if (payload.sub) {
        await client.join(`user:${payload.sub}`);
      }
      if (driverId) {
        await client.join(`driver:${driverId}`);
      }
      if (isCustomer) {
        await client.join('customers');
        if (payload.companyId) {
          await client.join(`customers:${payload.companyId}`);
        }
      }
      if (customerId) {
        await client.join(`customer:${customerId}`);
      }
      if (sellerId) {
        // Seller-scoped room: a vendor user only ever joins its own seller room.
        await client.join(`seller:${sellerId}`);
      }
      const phone = account.phone || payload.phone;
      if (phone) {
        const last10 = String(phone).replace(/\D/g, '').slice(-10);
        if (last10) await client.join(`customer-phone:${last10}`);
      }

      this.logger.log(`socket ${client.id} joined rooms for ${payload.sub || payload.email}`);
    } catch (err: any) {
      this.logger.warn(`socket ${client.id} connection warning: ${err.message}`);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`socket ${client.id} disconnected`);
  }

  emitToTenant(companyId: string, event: string, data: any) {
    try {
      this.server?.to(`tenant:${companyId}`).emit(event, data);
    } catch {
      /* ignore */
    }
  }

  emitToAllTenants(event: string, data: any) {
    try {
      const adapter: any = (this.server as any)?.sockets?.adapter;
      const roomKeys = Array.from((adapter?.rooms?.keys?.() ?? []) as Iterable<string>);
      const rooms = roomKeys.filter((room) => room.startsWith('tenant:'));
      if (rooms.length) this.server.to(rooms).emit(event, data);
    } catch {
      /* ignore */
    }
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

  emitToBranch(branchId: string, event: string, data: any) {
    try {
      this.server?.to(`branch:${branchId}`).emit(event, data);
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

  emitToCustomers(event: string, data: any, companyId?: string) {
    try {
      const room = companyId ? `customers:${companyId}` : 'customers';
      this.server?.to(room).emit(event, data);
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

  emitToDriver(driverId: string, event: string, data: any) {
    try {
      this.server?.to(`driver:${driverId}`).emit(event, data);
    } catch {
      /* ignore */
    }
  }

  emitToCustomerId(customerId: string, event: string, data: any) {
    try {
      this.server?.to(`customer:${customerId}`).emit(event, data);
    } catch {
      /* ignore */
    }
  }

  emitToSeller(sellerId: string, event: string, data: any) {
    try {
      if (sellerId) this.server?.to(`seller:${sellerId}`).emit(event, data);
    } catch {
      /* ignore */
    }
  }

  /** Legacy phone room. Prefer emitToCustomerId for new events. */
  emitToCustomer(phone: string, event: string, data: any) {
    try {
      const last10 = String(phone || '').replace(/\D/g, '').slice(-10);
      if (last10) this.server?.to(`customer-phone:${last10}`).emit(event, data);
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

  /** Force a principal's sockets to reconnect after an access change. */
  disconnectUser(userId: string) {
    try {
      this.server?.in(`user:${userId}`).disconnectSockets(true);
    } catch {
      /* ignore */
    }
  }
}

