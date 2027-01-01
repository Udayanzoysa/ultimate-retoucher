"use client";

import { api } from "@founders/api-client";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ImageOff } from "lucide-react";
import Link from "next/link";
import { creditCount, balanceDetail } from "@/components/balance-words";
import { BillingNote } from "@/components/billing-note";
import { creditKey, type Balance, type JobSummary, type Page } from "@/components/customer-data";
import { useCustomerSession } from "@/components/customer-shell";
import { Empty, ErrorNotice, Loading, PageIntro, Panel, Status } from "@/components/customer-ui";
import { licencesKey, type Licence } from "../licences/licence-data";
import { jobName, studioJobPath } from "../studio/api";
import { isReplaced, replacedWords } from "../studio/replaced";
import { verifyPath } from "../verify/verify-words";
import { licenceSummary } from "./dashboard-words";
import { productsKey, type Product } from "../buy/buy-data";
import { licenceOnSale } from "../licences/licence-words";
import styles from "./dashboard.module.css";

export function Dashboard() {
  const { user } = useCustomerSession();
  const balance = useQuery({ queryKey: creditKey, queryFn: ({ signal }) => api<Balance>("/credits/summary/", { signal }) });
  const licences = useQuery({ queryKey: licencesKey, queryFn: ({ signal }) => api<Licence[]>("/me/licences/", { signal }) });
  const products = useQuery({ queryKey: productsKey, queryFn: ({ signal }) => api<Product[]>("/products/", { signal }) });
  const jobs = useQuery({ queryKey: ["dashboard-jobs"], queryFn: ({ signal }) => api<Page<JobSummary>>("/jobs/?pageSize=3", { signal }) });
  const firstName = user?.fullName.trim().split(/\s+/)[0];
  const licence = licences.data ? licenceSummary(licences.data) : null;
  return <>
    <PageIntro title={firstName ? `Welcome, ${firstName}.` : "Your dashboard"} description="Open Studio, get the app or check your credits." action={<div className="page-actions"><Link className="button button-mint" href="/workspace">Open Studio</Link><Link className="button button-secondary" href="/downloads">Download the app</Link></div>} />
    <div className="dashboard-grid">
      <Panel title="Credits">
        {balance.isPending && <Loading label="Loading credits…" />}
        {balance.isError && <ErrorNotice error={balance.error} onRetry={balance.refetch} />}
        {balance.isSuccess && <><strong className="balance-figure">{creditCount(balance.data.available)}</strong><BillingNote /><p>{balanceDetail(balance.data)}</p><Link className="button button-mint button-small" href="/buy">Buy credits</Link></>}
      </Panel>
      <Panel title="Licence">
        {licences.isPending && <Loading label="Loading licence…" />}
        {licences.isError && <ErrorNotice error={licences.error} onRetry={licences.refetch} />}
        {licence && <><p>{licence.text}</p>{licence.kind === "none"
          ? (licenceOnSale(products.data) ? <Link className="button button-mint button-small" href="/buy">Buy a licence</Link> : null)
          : <Link className="text-link" href="/licences">Manage <ArrowUpRight size={14} aria-hidden="true" /></Link>}</>}
      </Panel>
      <Panel title="Account" className="account-summary" action={<Link href="/profile" className="text-link" aria-label="Edit profile"><ArrowUpRight size={16} /></Link>}>{user && <><strong>{user.fullName}</strong><p>{user.email}</p>{user.emailVerified ? <Status value={user.status} /> : <Link className="button button-secondary button-small" href={verifyPath("/dashboard")}>Verify email</Link>}</>}</Panel>
    </div>
    <Panel title="Recent edits" action={<Link className="text-link" href="/history">View all <ArrowUpRight size={14} /></Link>}>
      {jobs.isPending && <Loading label="Loading edits…" />}
      {jobs.isError && <ErrorNotice error={jobs.error} onRetry={jobs.refetch} />}
      {jobs.isSuccess && (jobs.data.results.length ? <div className="job-grid">{jobs.data.results.map((job) => <Link className="job-card" href={studioJobPath(job.id)} key={job.id}>{isReplaced(job) ? <span className={styles.replaced}><ImageOff size={23} aria-hidden="true" />{replacedWords}</span> : <img src={job.output?.previewUrl || job.original.previewUrl} alt="" />}<div><strong>{jobName(job)}</strong><Status value={job.status} /></div></Link>)}</div> : <Empty title="No edits yet" detail="Upload a photo to start your first job." action={<Link className="button button-secondary button-small" href="/workspace/new">New job</Link>} />)}
    </Panel>
    <Panel title="Help &amp; support"><div className="quick-links"><Link className="text-link" href="/help">Help</Link><Link className="text-link" href="/support">Contact support</Link></div></Panel>
  </>;
}
