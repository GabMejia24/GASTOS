/** The data routes of an empty account, for tests that run the real client against a fake server. */
export function fakeRest(address: string): Response | null {
  if (!address.includes('/rest/v1/')) return null;
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  if (address.includes('/rpc/fin_mail_status')) {
    return json({ connected: false, last_read_at: null, last_email_at: null, unread_total: 0, unread: [] });
  }
  if (!address.includes('/rpc/fin_month_summary')) return json([]);
  return json({
    month: '2027-03-01',
    usd_rate: null,
    budget: 0,
    spent: 0,
    left: 0,
    income: 0,
    held: 0,
    missing_rate: false,
    categories: [],
  });
}
