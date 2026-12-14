import { FinanceService } from './finance.service';

function service() {
  const svc: any = Object.create(FinanceService.prototype);
  svc.offers = {
    create: jest.fn(async () => ({ _id: 'offer1', companyId: 'comp1' })),
    findOneAndUpdate: jest.fn(async () => ({ _id: 'offer1', companyId: 'comp1', status: 'inactive' })),
  };
  svc.catalogue = { rebuild: jest.fn(async () => ({ projected: 1 })) };
  return svc;
}

describe('FinanceService offer projection refresh', () => {
  it('rebuilds the catalogue after offer creation', async () => {
    const svc = service();
    const created = await svc.createOffer('comp1', { title: 'Monsoon', discount: { percent: 10 } });
    expect(created._id).toBe('offer1');
    expect(svc.catalogue.rebuild).toHaveBeenCalledWith('comp1');
  });

  it('rebuilds the catalogue after a status change', async () => {
    const svc = service();
    await svc.setOfferStatus('comp1', 'offer1', 'inactive');
    expect(svc.catalogue.rebuild).toHaveBeenCalledWith('comp1');
  });

  it('does not fail the write when the rebuild fails', async () => {
    const svc = service();
    svc.catalogue.rebuild = jest.fn(async () => {
      throw new Error('projection unavailable');
    });
    await expect(svc.createOffer('comp1', { title: 'Still saved' })).resolves.toMatchObject({ _id: 'offer1' });
  });
});
