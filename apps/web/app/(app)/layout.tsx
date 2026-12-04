import { TableTools } from "@/components/table-tools";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { QueryTypes } from "sequelize";
import { getSequelize } from "@reales/database";
import { countMyUnread, moduleForPage, moduleStates, MODULES } from "@reales/domain";
import { hasPermission } from "@reales/rbac";
import { requireContext } from "@/lib/page-context";
import { LogoutButton } from "./logout-button";
import { AntProvider } from "@/components/ant-provider";
import { SidebarToggle } from "@/components/sidebar-toggle";
import { SidebarNav } from "./sidebar-nav";
import { CommandPalette } from "@/components/command-palette";
import { LanguageSwitch } from "@/components/language-switch";
import { getLang, translate } from "@/lib/i18n";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireContext();
  const lang = await getLang();
  // Owner/tenant portal accounts have no CRM access: send them to their own page.
  if (ctx.grants.length > 0 && ctx.grants.every((g) => g.permission === "portal.access")) redirect("/portal");
  // Independent reads run together instead of one after another.
  const [[t], unread, states] = await Promise.all([
    getSequelize().query<{ name: string; jurisdiction: string }>("SELECT name, jurisdiction FROM tenants WHERE id=:t", { replacements: { t: ctx.tenantId }, type: QueryTypes.SELECT }),
    countMyUnread(getSequelize(), ctx).catch(() => 0),
    moduleStates(getSequelize(), ctx.tenantId).catch(() => ({}) as Record<string, boolean>),
  ]);
  const modOn = (href: string) => { const m = moduleForPage(href); return !m || states[m] !== false; };
  const here = (await headers()).get("x-pathname") ?? "";
  const hereModule = moduleForPage(here);
  const disabled = hereModule && states[hereModule] === false ? MODULES.find((m) => m.key === hereModule) : undefined;
  const flat = [
    { href: "/notifications", label: unread ? `Notifications (${unread})` : "Notifications", show: true },
    { href: "/dashboard", label: "Dashboard", show: true },
    { href: "/insights", label: "Insights", show: hasPermission(ctx, "analytics.read") },
    { href: "/calendar", label: "Calendar", show: true },
    { href: "/tasks", label: "Tasks", show: true },
    { href: "/leads", label: "Leads", show: hasPermission(ctx, "lead.read") },
    { href: "/contacts", label: "Contacts", show: hasPermission(ctx, "contact.read") },
    { href: "/inventory", label: "Inventory", show: hasPermission(ctx, "inventory.read") || hasPermission(ctx, "inventory.manage") },
    { href: "/listings", label: "Listings", show: hasPermission(ctx, "listing.read") },
    { href: "/ledger", label: "Ledger", show: ctx.grants.some((g) => g.permission === "finance.read" && g.scope === "tenant") },
    { href: "/documents", label: "Documents", show: hasPermission(ctx, "document.read") || hasPermission(ctx, "document.manage") },
    { href: "/channels", label: "Messaging accounts", show: hasPermission(ctx, "channel.manage") },
    { href: "/assistant", label: "Assistant", show: true },
    { href: "/hr", label: "HR", show: true },
    { href: "/trash", label: "Trash", show: ["contact.update", "lead.assign", "listing.manage", "inventory.manage", "org.manage", "project.manage", "campaign.manage", "template.manage"].some((p) => hasPermission(ctx, p)) },
    { href: "/distribution", label: "Portals and feeds", show: hasPermission(ctx, "portal.manage") },
    { href: "/website", label: "Public website", show: hasPermission(ctx, "site.manage") },
    { href: "/searches", label: "Saved searches", show: hasPermission(ctx, "match.read") },
    { href: "/valuation", label: "Valuation", show: hasPermission(ctx, "valuation.run") },
    { href: "/calculators", label: "UAE calculators", show: true },
    { href: "/referrals", label: "Referrals", show: hasPermission(ctx, "referral.read") },
    { href: "/pools", label: "Lead pools", show: hasPermission(ctx, "pool.claim") || hasPermission(ctx, "pool.manage") },
    { href: "/calls", label: "Calls", show: hasPermission(ctx, "call.read") || hasPermission(ctx, "call.log") },
    { href: "/viewings", label: "Viewings", show: hasPermission(ctx, "viewing.read") },
    { href: "/availability", label: "Availability", show: hasPermission(ctx, "viewing.read") },
    { href: "/inbox", label: "Inbox", show: hasPermission(ctx, "inbox.read") },
    { href: "/templates", label: "Templates", show: hasPermission(ctx, "template.read") },
    { href: "/lead-sources", label: "Lead sources", show: hasPermission(ctx, "leadsource.manage") },
    { href: "/campaigns", label: "Broadcasts", show: hasPermission(ctx, "campaign.read") },
    { href: "/bots", label: "Bots", show: hasPermission(ctx, "bot.read") },
    { href: "/automation", label: "Automation", show: hasPermission(ctx, "workflow.read") },
    { href: "/deals", label: "Deals", show: hasPermission(ctx, "deal.read") },
    { href: "/finance", label: "Finance", show: hasPermission(ctx, "finance.read") || hasPermission(ctx, "commission.read") },
    { href: "/portfolios", label: "Portfolios", show: hasPermission(ctx, "portfolio.read") },
    { href: "/leases", label: "Leases", show: hasPermission(ctx, "lease.read") },
    { href: "/maintenance", label: "Maintenance", show: hasPermission(ctx, "maintenance.read") },
    { href: "/compliance", label: "Compliance", show: hasPermission(ctx, "kyc.read") || hasPermission(ctx, "case.read") || hasPermission(ctx, "dsr.manage") },
    { href: "/inspections", label: "Inspections", show: hasPermission(ctx, "inspection.read") },
    { href: "/projects", label: "Projects", show: hasPermission(ctx, "project.read") },
    { href: "/organization", label: "Organization", show: hasPermission(ctx, "org.read") },
    { href: "/portal-access", label: "Portal access", show: hasPermission(ctx, "portaluser.manage") },
    { href: "/imports", label: "Import / export", show: hasPermission(ctx, "import.manage") || hasPermission(ctx, "export.data") },
    { href: "/users", label: "Users", show: hasPermission(ctx, "user.read") },
    { href: "/roles", label: "Roles & permissions", show: hasPermission(ctx, "role.read") },
    { href: "/agents", label: "Agents", show: hasPermission(ctx, "commission.plan.manage") },
    { href: "/commissions", label: "Commissions", show: hasPermission(ctx, "commission.read") },
    { href: "/payouts", label: "Payouts", show: hasPermission(ctx, "payout.request") || hasPermission(ctx, "commission.approve") },
    { href: "/noticeboard", label: "Noticeboard", show: true },
    { href: "/google", label: "Google Workspace", show: hasPermission(ctx, "google.connect") },
    { href: "/photoshoots", label: "Photoshoots", show: hasPermission(ctx, "photoshoot.request") || hasPermission(ctx, "photoshoot.manage") },
    { href: "/claims", label: "Commission claims", show: hasPermission(ctx, "claim.read") || hasPermission(ctx, "claim.create") },
    { href: "/integrations", label: "API and webhooks", show: hasPermission(ctx, "apikey.manage") || hasPermission(ctx, "webhook.manage") },
    { href: "/support", label: "Support", show: true },
    { href: "/targets", label: "Targets", show: hasPermission(ctx, "target.read") },
    { href: "/checklists", label: "Deal checklists", show: hasPermission(ctx, "deal.checklist.manage") },
    { href: "/settings", label: "Settings", show: hasPermission(ctx, "sso.manage") || hasPermission(ctx, "dataprocessing.manage") || hasPermission(ctx, "usage.read") },
    { href: "/settings/modules", label: "Modules and automation", show: hasPermission(ctx, "tenant.manage") },
    { href: "/audit", label: "Audit log", show: hasPermission(ctx, "audit.read") },
  ].filter((n) => n.show && modOn(n.href));
  const byHref = new Map(flat.map((n) => [n.href, n]));
  const groupDefs: Record<string, string[]> = {"Overview": ["/dashboard", "/assistant", "/insights", "/noticeboard", "/support", "/notifications", "/calendar", "/google", "/tasks"], "Sales": ["/leads", "/documents", "/pools", "/calls", "/contacts", "/viewings", "/availability", "/deals", "/targets", "/checklists", "/searches", "/referrals", "/valuation", "/calculators"], "Inventory": ["/inventory", "/listings", "/distribution", "/website", "/photoshoots", "/projects"], "Marketing": ["/inbox", "/channels", "/lead-sources", "/templates", "/campaigns", "/bots", "/automation"], "People": ["/hr"], "Property management": ["/portfolios", "/leases", "/maintenance", "/inspections"], "Finance": ["/finance", "/ledger", "/commissions", "/payouts", "/claims", "/agents"], "Compliance": ["/compliance"], "Administration": ["/organization", "/users", "/roles", "/portal-access", "/imports", "/settings", "/settings/modules", "/integrations", "/trash", "/audit"]};
  const groups = Object.entries(groupDefs).map(([title, hrefs]) => ({
    title: translate(lang, title),
    items: hrefs.map((h) => byHref.get(h)).filter((n): n is NonNullable<typeof n> => !!n).map((n) => ({ href: n.href, label: translate(lang, n.href === "/notifications" ? "Notifications" : n.label), count: n.href === "/notifications" ? unread : undefined })),
  }));
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="logo">R</span>
          <div className="brand-text min-w-0"><p className="truncate font-semibold text-white">{t?.name ?? "Reales"}</p><p className="truncate text-xs opacity-60">{t?.jurisdiction}</p></div>
          <SidebarToggle />
        </div>
        <SidebarNav groups={groups} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="topbar">
          <CommandPalette pages={flat.map((n) => ({ href: n.href, label: translate(lang, n.label) }))} />
          <div className="flex items-center gap-2"><LanguageSwitch lang={lang} /><LogoutButton /></div>
        </header>
        <main className="content"><AntProvider rtl={lang === "ar"}>
          {disabled ? (
            <section className="card mx-auto mt-10 max-w-xl p-8 text-center">
              <h1 className="text-xl font-semibold">{disabled.label} is turned off</h1>
              <p className="muted mt-2 text-sm">Your company has switched this part of the CRM off. {hasPermission(ctx, "tenant.manage") ? "You can turn it back on under Modules and automation." : "Ask an administrator if you need it."}</p>
              {hasPermission(ctx, "tenant.manage") && <Link className="btn mt-4 inline-block" href="/settings/modules">Open Modules and automation</Link>}
            </section>
          ) : children}
          <TableTools />
        </AntProvider></main>
      </div>
    </div>
  );
}
