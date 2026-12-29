"use client";

import { api } from "@founders/api-client";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Copy, Download as DownloadIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { dateLabel, type Announcement, type Page } from "@/components/customer-data";
import { Empty, ErrorNotice, Loading, PageIntro, Panel } from "@/components/customer-ui";
import { archLabel, downloadMeta, downloadsKey, latestDownloads, platformLabel, type Download } from "./release-words.ts";
import styles from "./resources.module.css";

function CopyHash({ value }: { value: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  return <div className={styles.copyRow}>
    <button type="button" className="button button-secondary button-small" onClick={() => void copy()}><Copy size={14} aria-hidden="true" /> Copy</button>
    <span role="status">{status === "copied" ? "Copied" : status === "failed" ? "Couldn’t copy. Select the text and copy it yourself." : ""}</span>
  </div>;
}

function DownloadItem({ item }: { item: Download }) {
  const name = `${platformLabel(item.os)} ${archLabel(item.os, item.arch)}`;
  return <li className={styles.item}>
    <div className={styles.head}>
      <div className={styles.title}>
        <strong>Version {item.version}</strong>
        {item.channel === "beta" && <span className={styles.beta}>Beta</span>}
        <span className={styles.meta}>{downloadMeta(item)}</span>
      </div>
      <a className="button button-mint button-small" href={item.url} aria-label={`Download version ${item.version} for ${name}`}><DownloadIcon size={14} aria-hidden="true" /> Download</a>
    </div>
    {item.notes.trim() && <p className={styles.notes}>{item.notes}</p>}
    {item.sha256 && <details className={styles.check}><summary>Check the file</summary><div>
      <span>SHA-256</span><code className={styles.hash}>{item.sha256}</code><CopyHash value={item.sha256} />
    </div></details>}
  </li>;
}

function Platform({ title, items }: { title: string; items: Download[] }) {
  return <Panel title={title}>
    {items.length ? <ul className={styles.list}>{items.map((item) => <DownloadItem key={item.id} item={item} />)}</ul> : <p className={styles.soon}>Coming soon</p>}
  </Panel>;
}

export function Downloads() {
  const downloads = useQuery({ queryKey: downloadsKey, queryFn: ({ signal }) => api<Download[]>("/downloads/", { signal }) });
  const latest = downloads.data ? latestDownloads(downloads.data) : null;
  return <><PageIntro title="Downloads" description="Get the Ultimate Retoucher app for your computer." />
    {downloads.isPending && <Loading label="Checking for the latest app…" />}
    {downloads.isError && <ErrorNotice error={downloads.error} onRetry={downloads.refetch} />}
    {latest && (latest.windows.length || latest.mac.length
      ? <div className={styles.platforms}><Platform title="Windows" items={latest.windows} /><Platform title="Mac" items={latest.mac} /></div>
      : <Empty title="Coming soon" detail="The app isn’t ready to download yet." />)}
  </>;
}

export function Resources() {
  const posts = useQuery({ queryKey: ["customer-announcements"], queryFn: ({ signal }) => api<Page<Announcement>>("/dashboard/announcements/", { signal }) });
  return <><PageIntro title="Resources" description="Studio announcements and help with common workflows." /><div className="two-pane"><Panel title="Announcements">
    {posts.isPending && <Loading label="Loading announcements…" />}
    {posts.isError && <ErrorNotice error={posts.error} onRetry={posts.refetch} />}
    {posts.isSuccess && (posts.data.results.length ? <ul className="list-plain">{posts.data.results.map((post) => <li key={post.id}><div><strong>{post.title}</strong><small>{dateLabel(post.publishedAt)}</small><p>{post.body}</p></div></li>)}</ul> : <Empty title="No announcements yet" />)}
  </Panel><Panel title="Help &amp; support"><p>For editing, upload and credit questions, start with Help, or write to us.</p><div className="quick-links"><Link className="text-link" href="/help">Open Help <ArrowUpRight size={14} aria-hidden="true" /></Link><Link className="text-link" href="/support">Contact support <ArrowUpRight size={14} aria-hidden="true" /></Link></div></Panel></div></>;
}
