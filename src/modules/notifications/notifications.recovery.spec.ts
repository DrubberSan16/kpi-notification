import { NotificationsGateway } from './notifications.gateway';
import { NotificationsService } from './notifications.service';

describe('Recuperación del canal de avisos', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it.each([
    [503, 'session-service-unavailable'],
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [200, 'unauthorized'],
  ] as const)('valida sesión e identidad al recuperar un cursor (%i)', async (status, reason) => {
    const server = { use: jest.fn() };
    new NotificationsGateway().afterInit(server as any);
    const middleware = server.use.mock.calls[0][0];
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(
      JSON.stringify({ user: { userId: 'another' } }), { status },
    ));
    const next = jest.fn();
    await middleware({ recovered: true, data: { authUser: { userId: 'original' } },
      handshake: { auth: { token: 'local' } } }, next);
    expect(next).toHaveBeenCalledWith(new Error(reason));
  });

  it('filtra al destinatario antes de limitar el historial y rechaza consultas sin identidad', async () => {
    const qb = { where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(), addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(), getMany: jest.fn().mockResolvedValue([]) };
    const service: NotificationsService = Object.assign(Object.create(NotificationsService.prototype), {
      outboxRepo: { createQueryBuilder: () => qb },
    });
    expect(await service.listInAppNotifications({})).toEqual([]);
    expect(qb.getMany).not.toHaveBeenCalled();
    await service.listInAppNotifications({ recipient: 'user,user,mail', limit: 40 });
    expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('jsonb_exists_any'), { tokens: ['user', 'mail'] });
    expect(qb.take).toHaveBeenCalledWith(40);
  });
});
