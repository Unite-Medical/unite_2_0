import test from 'node:test';
import assert from 'node:assert/strict';
import { planOrganizationUpdate } from '../api/admin/organizations.js';
import { planPaymentMethodAction } from '../api/admin/payment-methods.js';
import { planContractPriceAction } from '../api/admin/contract-prices.js';
import { planNotificationRecipientAction } from '../api/admin/notification-recipients.js';
import { planRepGrantAction } from '../api/admin/rep-grants.js';
import { buildAuthoritativeOrderDraft } from '../api/_lib/commerce.js';

const organization = {
  id: 'org_review', name: 'Review Account', approval_status: 'manual_review', status: 'active',
  tier: 'A', terms: 'net60', credit_limit: 50000, revision: 2,
};

test('first account approval resets to retail ACH with no automatic credit and revokes stale sessions', () => {
  const result = planOrganizationUpdate(organization, { approval_status: 'approved' }, {
    actorId: 'usr_admin', now: new Date('2026-07-19T12:00:00.000Z'),
  });
  assert.equal(result.ok, true);
  assert.equal(result.organization.tier, 'C');
  assert.equal(result.organization.terms, 'ach');
  assert.equal(result.organization.credit_limit, 0);
  assert.equal(result.organization.approved_by, 'usr_admin');
  assert.equal(result.ensure_ach, true);
  assert.equal(result.revoke_sessions, true);
  assert.equal(result.expected_revision, 2);
  assert.equal(result.organization.revision, 3);
});

test('organization policy endpoint rejects derived spend and invalid commercial values', () => {
  assert.equal(planOrganizationUpdate(organization, { total_spend: 1 }, { actorId: 'usr_admin' }).reason, 'invalid_organization_patch');
  assert.equal(planOrganizationUpdate(organization, { credit_limit: -1 }, { actorId: 'usr_admin' }).reason, 'invalid_credit_limit');
  assert.equal(planOrganizationUpdate(organization, { tier: 'VIP' }, { actorId: 'usr_admin' }).reason, 'invalid_tier');
});

test('approved account commercial changes are revisioned without granting approval again', () => {
  const approved = { ...organization, approval_status: 'approved', tier: 'C', terms: 'ach', credit_limit: 0 };
  const result = planOrganizationUpdate(approved, { tier: 'B', terms: 'net30', credit_limit: 10000 }, { actorId: 'usr_admin' });
  assert.equal(result.ok, true);
  assert.equal(result.organization.tier, 'B');
  assert.equal(result.organization.terms, 'net30');
  assert.equal(result.organization.credit_limit, 10000);
  assert.equal(result.ensure_ach, false);
  assert.equal(result.revoke_sessions, false);
});

test('payment rails fail closed until the account is approved and retain explicit credit limits', () => {
  assert.equal(planPaymentMethodAction({
    organization, method: 'net30', action: 'enable', credit_limit: 1000, actorId: 'usr_admin',
  }).reason, 'account_not_approved');
  const approved = { ...organization, approval_status: 'approved' };
  const enabled = planPaymentMethodAction({
    organization: approved, method: 'net30', action: 'enable', credit_limit: 1000,
    actorId: 'usr_admin', now: new Date('2026-07-19T12:00:00.000Z'),
  });
  assert.equal(enabled.ok, true);
  assert.equal(enabled.row.status, 'active');
  assert.equal(enabled.row.credit_limit, 1000);
  assert.equal(enabled.row.approved_by, 'usr_admin');
  assert.equal(planPaymentMethodAction({
    organization: approved, method: 'ach', action: 'set_limit', credit_limit: 1000, actorId: 'usr_admin',
  }).reason, 'payment_method_not_found');
});

test('staff can save contract pricing before approval and checkout applies it only after approval', () => {
  const product = { sku: 'SKU-1', name: 'Test product', landed_cost: 10, price: 30 };
  const actor = { role: 'sales', email: 'jacobe@unitemedical.net' };
  const input = { organization, product, action: 'set', unit_price: 20, actorId: 'usr_sales', actor };
  const saved = planContractPriceAction(input);
  assert.equal(saved.ok, true);
  assert.equal(saved.row.org_id, organization.id);
  assert.equal(saved.row.unit_price, 20);
  assert.equal(planContractPriceAction({ ...input, actor: { role: 'customer' } }).reason, 'pricing_authority_required');
  assert.equal(planContractPriceAction({
    ...input, organization: { ...organization, approval_status: 'suspended' },
  }).reason, 'account_not_approved');
  assert.equal(planContractPriceAction({
    ...input, organization: { ...organization, status: 'disabled' },
  }).reason, 'account_not_approved');

  const profile = { id: 'usr_buyer', org_id: organization.id, role: 'customer', status: 'active' };
  const draft = {
    context: {
      session: { user_id: profile.id, org_id: organization.id, role: 'customer' },
      profile,
      organization,
      membership: { user_id: profile.id, org_id: organization.id, role: 'owner', status: 'active' },
    },
    request: {
      po_number: 'PO-1', payment_method: 'ach', ship_to_address_id: 'address-1',
      lines: [{ sku: product.sku, qty: 2 }],
    },
    products: [product],
    contractRows: [saved.row],
    paymentMethods: [{ method: 'ach', org_id: organization.id, status: 'active' }],
    addresses: [{ id: 'address-1', org_id: organization.id }],
  };
  assert.equal(buildAuthoritativeOrderDraft(draft).reason, 'account_not_approved');

  const approved = planOrganizationUpdate(organization, { approval_status: 'approved' }, {
    actorId: 'usr_admin',
  });
  const afterApproval = buildAuthoritativeOrderDraft({
    ...draft, context: { ...draft.context, organization: approved.organization },
  });
  assert.equal(afterApproval.ok, true);
  assert.equal(afterApproval.lines[0].pricing_basis, 'contract');
  assert.equal(afterApproval.order.subtotal, 40);
});

test('contract prices require an authoritative cost and enforce Jacobe’s 35 percent authority', () => {
  const approved = { ...organization, approval_status: 'approved' };
  const product = { sku: 'SKU-COSTED', landed_cost: 70, price: 120 };
  const tooLow = planContractPriceAction({
    organization: approved, product, actor:{role:'sales',email:'jacobe@unitemedical.net'}, action: 'set', unit_price: 99, min_qty: 1, actorId: 'usr_admin',
  });
  assert.equal(tooLow.reason, 'damon_approval_required');
  assert.equal(tooLow.minimum_price, 107.7);
  const valid = planContractPriceAction({
    organization: approved, product, actor:{role:'sales',email:'jacobe@unitemedical.net'}, action: 'set', unit_price: 107.70, min_qty: 1,
    actorId: 'usr_admin', now: new Date('2026-07-19T12:00:00.000Z'),
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.row.status, 'active');
  const suspended = planContractPriceAction({
    organization: approved, product, existing: valid.row, action: 'suspend', min_qty: 1, actorId: 'usr_admin',
  });
  assert.equal(suspended.ok, true);
  assert.equal(suspended.row.status, 'suspended');
  assert.equal(planContractPriceAction({
    organization: approved, product: { sku: 'NO-COST' }, action: 'set', unit_price: 10, actorId: 'usr_admin',
  }).reason, 'cost_basis_required');
});

test('notification recipients normalize emails and allow only known event types', () => {
  const active = { ...organization, status: 'active' };
  const added = planNotificationRecipientAction({
    organization: active, action: 'upsert', email: '  AP@Customer.Test ', events: ['invoice', 'shipped', 'invoice'],
    actorId: 'usr_admin', now: new Date('2026-07-19T12:00:00.000Z'),
  });
  assert.equal(added.ok, true);
  assert.equal(added.row.email, 'ap@customer.test');
  assert.deepEqual(added.row.events, ['invoice', 'shipped']);
  assert.equal(planNotificationRecipientAction({
    organization: active, action: 'upsert', email: 'ap@customer.test', events: ['password_reset'], actorId: 'usr_admin',
  }).reason, 'invalid_notification_events');
  const removed = planNotificationRecipientAction({
    organization: active, existing: added.row, action: 'remove', email: added.row.email, actorId: 'usr_admin',
  });
  assert.equal(removed.ok, true);
  assert.equal(removed.remove, true);
});

test('rep authority accepts only eligible active reps, known grants, and bounded discount caps', () => {
  const profile = { id: 'usr_rep', role: 'rep', status: 'active' };
  const granted = planRepGrantAction({
    profile, grant: 'discount', action: 'grant', max_discount_pct: 12,
    actorId: 'usr_admin', now: new Date('2026-07-19T12:00:00.000Z'),
  });
  assert.equal(granted.ok, true);
  assert.equal(granted.row.max_discount_pct, 12);
  assert.equal(planRepGrantAction({ profile, grant: 'discount', action: 'grant', max_discount_pct: 101, actorId: 'usr_admin' }).reason, 'invalid_discount_cap');
  assert.equal(planRepGrantAction({ profile, grant: 'root_access', action: 'grant', actorId: 'usr_admin' }).reason, 'invalid_rep_grant');
  const revoked = planRepGrantAction({ profile, existing: granted.row, grant: 'discount', action: 'revoke', actorId: 'usr_admin' });
  assert.equal(revoked.ok, true);
  assert.equal(revoked.remove, true);
});

test('explicit card setup survives approval without enabling pending orders or credit', () => {
  const company = {...organization, terms:'card'};
  const actor = {role:'admin', user_id:'owner', email:'damon@unitemedical.net'};
  const input = {organization:company, method:'card', action:'enable', actor, actorId:actor.user_id};
  const grant = planPaymentMethodAction(input);
  assert.ok(grant.ok);
  assert.equal(grant.row.credit_limit, null);
  for (const patch of [{actor:null}, {actor:{...actor,role:'sales'}}, {actor:{...actor,email:'other@example.test'}},
    {method:'net30'}, {method:'ach'}, {action:'set_limit'}, {organization}, {organization:{...company,status:'disabled'}},
    {organization:{...company,approval_status:'suspended'}}]) assert.equal(planPaymentMethodAction({...input,...patch}).ok,false);
  const revoked = planPaymentMethodAction({...input,action:'suspend',existing:grant.row});
  assert.equal(revoked.row.status,'suspended');
  const approval = cardGrant => planOrganizationUpdate(company,{approval_status:'approved'},{actorId:actor.user_id,cardGrant});
  assert.equal(approval(null).organization.terms,'ach');
  assert.equal(approval({...grant.row,org_id:'other'}).organization.terms,'ach');
  assert.equal(approval(revoked.row).organization.terms,'ach');
  const approved=approval(grant.row);
  assert.equal(approved.organization.terms,'card');
  assert.equal(approved.ensure_ach,true);
  assert.equal(approved.organization.credit_limit,0);
  const org_id=company.id;
  const context={organization:company,profile:{id:'u',org_id,role:'customer',status:'active'},
    session:{user_id:'u',org_id,role:'customer'},membership:{org_id,user_id:'u',role:'owner',status:'active'}};
  const order={context,products:[{sku:'EXAMPLE',price:10}],request:{payment_method:'card',ship_to_address_id:'x',po_number:'test',lines:[{sku:'EXAMPLE',qty:1}]},addresses:[{org_id,id:'x'}],paymentMethods:[grant.row]};
  assert.equal(buildAuthoritativeOrderDraft(order).reason,'account_not_approved');
  context.organization=approved.organization;
  assert.equal(buildAuthoritativeOrderDraft(order).order.payment_method,'card');
  assert.equal(buildAuthoritativeOrderDraft({...order,paymentMethods:[revoked.row]}).reason,'payment_method_not_allowed');
});
