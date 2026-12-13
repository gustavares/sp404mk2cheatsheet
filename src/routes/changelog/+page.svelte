<script lang="ts">
	import { onMount } from 'svelte';
	import {
		ArrowLeft,
		CircleDot,
		ExternalLink,
		GitCommitHorizontal,
		GitPullRequest,
		Sparkles
	} from '@lucide/svelte';
	import { resolve } from '$app/paths';
	import type { Inline, Link } from '#lib/changelog/markdown.js';
	import {
		formatDate,
		isUnseen,
		refChipLabel,
		refDescription,
		releaseAnchor,
		repoSlug
	} from '#lib/changelog/present.js';
	import { REPO_URL } from '#lib/site.js';
	import { whatsNewStore } from '#lib/stores/whatsnew.svelte.js';
	import { APP_VERSION } from '#lib/version.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const releases = $derived(data.releases);
	const latest = $derived(releases[0]);
	const first = $derived(releases[releases.length - 1]);
	const repo = repoSlug(REPO_URL);

	/** The version this browser had seen before opening the page (null on a first visit). */
	let seenBefore = $state<string | null>(null);
	const unseenCount = $derived(releases.filter((r) => isUnseen(r.version, seenBefore)).length);

	/** The release at the top of the viewport, highlighted in the index. */
	let current = $state<string | null>(null);

	onMount(() => {
		whatsNewStore.load();
		seenBefore = whatsNewStore.lastSeen;
		whatsNewStore.markSeen();

		const articles = releases
			.map((r) => document.getElementById(releaseAnchor(r.version)))
			.filter((el): el is HTMLElement => el !== null);
		const visible: Record<string, boolean> = {};
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) visible[entry.target.id] = entry.isIntersecting;
				const top = articles.find((el) => visible[el.id]);
				if (top) current = top.id;
			},
			{ rootMargin: '-72px 0px -55% 0px' }
		);
		for (const el of articles) observer.observe(el);
		return () => observer.disconnect();
	});
</script>

{#snippet inline(nodes: readonly Inline[])}
	{#each nodes as node, i (i)}
		{#if node.type === 'text'}
			{node.text}
		{:else if node.type === 'code'}
			<code>{node.text}</code>
		{:else if node.type === 'strong'}
			<strong>{@render inline(node.children)}</strong>
		{:else}
			{@render link(node)}
		{/if}
	{/each}
{/snippet}

{#snippet link(node: Link)}
	{@const chip = refChipLabel(node, repo)}
	{#if chip && node.ref}
		<a
			class="cl-ref cl-ref--{node.ref.kind}"
			href={node.href}
			target="_blank"
			rel="external noopener noreferrer"
			title={refDescription(node)}
			aria-label={refDescription(node)}
		>
			{#if node.ref.kind === 'pr'}
				<GitPullRequest size={11} aria-hidden="true" />
			{:else if node.ref.kind === 'issue'}
				<CircleDot size={11} aria-hidden="true" />
			{:else}
				<GitCommitHorizontal size={11} aria-hidden="true" />
			{/if}
			<span>{chip}</span>
		</a>
	{:else}
		<a class="cl-link" href={node.href} target="_blank" rel="external noopener noreferrer"
			>{@render inline(node.children)}</a
		>
	{/if}
{/snippet}

<main id="main-content" class="container cl-page" tabindex="-1">
	<header class="cl-hero">
		<div class="cl-hero__text">
			<p class="cl-hero__eyebrow">
				<Sparkles size={14} aria-hidden="true" />
				<span>Release log</span>
			</p>
			<h1 class="cl-hero__title">What’s new</h1>
			<p class="cl-hero__lead">
				Every update to the SP-404MKII cheat sheet, newest first. Each one gets a version number,
				the date it went live and a link to the work behind it.
			</p>
		</div>

		<dl class="cl-hero__stats">
			<div class="cl-stat cl-stat--accent">
				<dt>Version</dt>
				<dd>v{APP_VERSION}</dd>
			</div>
			<div class="cl-stat">
				<dt>Updated</dt>
				<dd><time datetime={latest.date}>{formatDate(latest.date)}</time></dd>
			</div>
			<div class="cl-stat">
				<dt>Releases</dt>
				<dd>
					{releases.length}
					<span class="cl-stat__note"
						>since <time datetime={first.date}>{formatDate(first.date)}</time></span
					>
				</dd>
			</div>
		</dl>

		<div class="cl-hero__actions">
			<a class="cl-btn cl-btn--primary" href={resolve('/')}>
				<ArrowLeft size={15} aria-hidden="true" />
				<span>Back to the cheat sheet</span>
			</a>
			<a
				class="cl-btn"
				href="{REPO_URL}/blob/main/CHANGELOG.md"
				target="_blank"
				rel="external noopener noreferrer"
			>
				<ExternalLink size={14} aria-hidden="true" />
				<span>CHANGELOG.md on GitHub</span>
			</a>
		</div>
	</header>

	{#if unseenCount > 0}
		<p class="cl-since" role="status">
			<Sparkles size={15} aria-hidden="true" />
			<span>
				<strong>{unseenCount} {unseenCount === 1 ? 'release' : 'releases'}</strong> since your last
				visit (v{seenBefore}), marked <span class="cl-badge cl-badge--new">New</span> below.
			</span>
		</p>
	{/if}

	<div class="cl-body">
		<nav class="cl-index" aria-label="Releases">
			<h2 class="cl-index__heading">Releases</h2>
			<ol class="cl-index__list">
				{#each releases as release (release.version)}
					{@const anchor = releaseAnchor(release.version)}
					<li>
						<a
							class="cl-index__link"
							class:cl-index__link--current={current === anchor}
							aria-current={current === anchor ? 'location' : undefined}
							href="#{anchor}"
						>
							<span class="cl-index__version">v{release.version}</span>
							<span class="cl-index__title">{release.title}</span>
							{#if isUnseen(release.version, seenBefore)}
								<span class="cl-index__new" aria-hidden="true"></span>
								<span class="visually-hidden">(new)</span>
							{/if}
						</a>
					</li>
				{/each}
			</ol>
		</nav>

		<ol class="cl-timeline">
			{#each releases as release, index (release.version)}
				{@const anchor = releaseAnchor(release.version)}
				{@const unseen = isUnseen(release.version, seenBefore)}
				<li
					class="cl-timeline__item"
					class:cl-timeline__item--latest={index === 0}
					class:cl-timeline__item--new={unseen}
				>
					<article
						class="cl-release"
						class:cl-release--latest={index === 0}
						id={anchor}
						aria-labelledby="{anchor}-title"
					>
						<header class="cl-release__header">
							<h2 class="cl-release__heading" id="{anchor}-title">
								<a class="cl-release__version" href="#{anchor}">v{release.version}</a>
								<span class="cl-release__name">{release.title}</span>
							</h2>
							<p class="cl-release__meta">
								<time datetime={release.date}>{formatDate(release.date)}</time>
								{#if index === 0}
									<span class="cl-badge cl-badge--latest">Latest</span>
								{/if}
								{#if unseen}
									<span class="cl-badge cl-badge--new">New</span>
								{/if}
							</p>
						</header>

						{#if release.summary}
							<p class="cl-release__summary cl-prose">{@render inline(release.summary.content)}</p>
						{/if}

						{#each release.sections as section (section.type)}
							<div class="cl-changes cl-changes--{section.type.toLowerCase()}">
								<h3 class="cl-changes__title">{section.type}</h3>
								<ul class="cl-changes__list cl-prose">
									{#each section.items as item (item.line)}
										<li>{@render inline(item.content)}</li>
									{/each}
								</ul>
							</div>
						{/each}
					</article>
				</li>
			{/each}
		</ol>
	</div>
</main>

<style>
	.cl-page {
		padding-block: 1rem 3rem;
	}

	.cl-hero,
	.cl-since,
	.cl-body {
		max-width: 68rem;
		margin-inline: auto;
	}

	/* Hero: the same orange-tinted banner as My Sheet */
	.cl-hero {
		display: grid;
		gap: 1rem;
		padding: clamp(1rem, 3vw, 1.5rem);
		margin-bottom: 1.25rem;
		background: linear-gradient(135deg, rgba(234, 88, 12, 0.12), rgba(30, 41, 59, 0.5));
		border: 1px solid rgba(234, 88, 12, 0.35);
		border-radius: 0.75rem;
	}

	.cl-hero__eyebrow {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		margin: 0;
		font-size: 0.72rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: #fdba74;
	}

	.cl-hero__title {
		margin: 0.25rem 0 0.4rem;
		font-size: clamp(1.5rem, 4.5vw, 2rem);
		font-weight: 900;
		line-height: 1.1;
		letter-spacing: -0.01em;
		color: #f8fafc;
	}

	.cl-hero__lead {
		margin: 0;
		max-width: 62ch;
		font-size: 0.88rem;
		line-height: 1.5;
		color: #cbd5e1;
	}

	.cl-hero__stats {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin: 0;
	}

	.cl-stat {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		gap: 0.15rem;
		padding: 0.45rem 0.65rem;
		background: rgba(13, 15, 20, 0.6);
		border: 1px solid #2a3344;
		border-radius: 0.5rem;
	}

	.cl-stat dt {
		font-size: 0.62rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: #94a3b8;
	}

	.cl-stat dd {
		margin: 0;
		font-size: 0.98rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		color: #f8fafc;
		white-space: nowrap;
	}

	.cl-stat--accent dd {
		color: #fdba74;
	}

	.cl-stat__note {
		display: block;
		font-size: 0.68rem;
		font-weight: 600;
		color: #94a3b8;
	}

	.cl-hero__actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
	}

	.cl-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
		padding: 0.45rem 0.9rem;
		font-size: 0.82rem;
		font-weight: 600;
		color: #cbd5e1;
		text-decoration: none;
		background: #141822;
		border: 1px solid #273042;
		border-radius: 0.45rem;
		transition: all 0.15s ease;
	}

	.cl-btn:hover {
		color: #f8fafc;
		background: #1a202c;
		border-color: #ea580c;
	}

	.cl-btn--primary {
		color: #ffffff;
		font-weight: 700;
		background: #ea580c;
		border-color: #f97316;
	}

	.cl-btn--primary:hover {
		background: #f97316;
		border-color: #fb923c;
	}

	@media (min-width: 760px) {
		.cl-hero {
			grid-template-columns: minmax(0, 1fr) minmax(0, 22rem);
			align-items: end;
			column-gap: 1.5rem;
		}

		.cl-hero__actions {
			grid-column: 1 / -1;
		}
	}

	/* "Since your last visit" */
	.cl-since {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		margin-block: 0 1.25rem;
		padding: 0.6rem 0.85rem;
		font-size: 0.82rem;
		color: #cbd5e1;
		background: rgba(234, 88, 12, 0.08);
		border: 1px solid rgba(234, 88, 12, 0.3);
		border-radius: 0.5rem;
	}

	.cl-since :global(svg) {
		flex-shrink: 0;
		color: #f97316;
	}

	.cl-since strong {
		color: #f8fafc;
	}

	/* Layout: chips over the timeline on phones, a sticky index beside it on wide screens */
	.cl-body {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.cl-index {
		min-inline-size: 0;
	}

	.cl-index__heading {
		margin: 0 0 0.45rem;
		font-size: 0.68rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: #94a3b8;
	}

	.cl-index__list {
		display: flex;
		gap: 0.38rem;
		margin: 0;
		padding: 0 0 0.3rem;
		list-style: none;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scrollbar-width: thin;
		scrollbar-color: #334155 transparent;
	}

	.cl-index__list li {
		flex-shrink: 0;
	}

	.cl-index__link {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.3rem 0.65rem;
		font-size: 0.75rem;
		font-weight: 700;
		color: #94a3b8;
		text-decoration: none;
		white-space: nowrap;
		background: #181c24;
		border: 1px solid #262c38;
		border-radius: 0.35rem;
		transition:
			color 0.12s ease,
			background-color 0.12s ease,
			border-color 0.12s ease;
	}

	.cl-index__link:hover {
		color: #f1f5f9;
		border-color: #475569;
	}

	.cl-index__link--current {
		color: #ffffff;
		background: #ea580c;
		border-color: #fb923c;
	}

	.cl-index__version {
		font-family: ui-monospace, 'SF Mono', 'Cascadia Code', Menlo, monospace;
		font-variant-numeric: tabular-nums;
	}

	.cl-index__title {
		display: none;
	}

	.cl-index__new {
		width: 0.42rem;
		height: 0.42rem;
		flex-shrink: 0;
		border-radius: 50%;
		background: #f97316;
	}

	.cl-index__link--current .cl-index__new {
		background: #ffffff;
	}

	@media (min-width: 960px) {
		.cl-body {
			display: grid;
			grid-template-columns: 16rem minmax(0, 1fr);
			gap: 1.75rem;
			align-items: start;
		}

		.cl-index {
			position: sticky;
			top: 4.5rem;
			max-height: calc(100dvh - 5.25rem);
			overflow-y: auto;
			overscroll-behavior: contain;
			scrollbar-width: thin;
			scrollbar-color: #334155 transparent;
		}

		.cl-index__list {
			flex-direction: column;
			gap: 0.1rem;
			padding: 0;
			overflow-x: visible;
		}

		.cl-index__link {
			display: grid;
			grid-template-columns: 4.1rem minmax(0, 1fr) auto;
			align-items: baseline;
			width: 100%;
			padding: 0.38rem 0.55rem;
			background: transparent;
			border-color: transparent;
		}

		.cl-index__new {
			align-self: center;
		}

		.cl-index__link:hover {
			background: #13161c;
			border-color: #262c38;
		}

		.cl-index__link--current,
		.cl-index__link--current:hover {
			color: #fdba74;
			background: rgba(234, 88, 12, 0.12);
			border-color: rgba(234, 88, 12, 0.4);
		}

		.cl-index__title {
			display: block;
			font-weight: 600;
			line-height: 1.3;
			color: #cbd5e1;
			white-space: normal;
		}

		.cl-index__link--current .cl-index__title {
			color: #f8fafc;
		}

		.cl-index__link--current .cl-index__new {
			background: #f97316;
		}
	}

	/* Timeline */
	.cl-timeline {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 1rem;
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.cl-timeline::before {
		content: '';
		position: absolute;
		inset-block: 1rem;
		inset-inline-start: 0.36rem;
		width: 2px;
		background: linear-gradient(#ea580c, #2a3344 9rem, #1c222e);
		border-radius: 1px;
	}

	.cl-timeline__item {
		position: relative;
		padding-inline-start: 1.35rem;
	}

	.cl-timeline__item::before {
		content: '';
		position: absolute;
		top: 1.05rem;
		inset-inline-start: 0;
		width: 0.75rem;
		height: 0.75rem;
		background: #0d0f13;
		border: 2px solid #3b4559;
		border-radius: 50%;
	}

	.cl-timeline__item--new::before {
		border-color: #f97316;
	}

	.cl-timeline__item--latest::before {
		background: #ea580c;
		border-color: #fb923c;
		box-shadow: 0 0 0 4px rgba(234, 88, 12, 0.18);
	}

	.cl-release {
		min-inline-size: 0;
		padding: clamp(0.85rem, 2.5vw, 1.15rem) clamp(0.9rem, 2.5vw, 1.35rem);
		background: #13161c;
		border: 1px solid #222731;
		border-radius: 0.7rem;
		scroll-margin-top: 4.5rem;
	}

	.cl-release--latest {
		background: linear-gradient(180deg, rgba(234, 88, 12, 0.07), #13161c 6rem);
		border-color: rgba(234, 88, 12, 0.4);
	}

	.cl-release:target {
		border-color: #ea580c;
		box-shadow: 0 0 0 1px rgba(234, 88, 12, 0.35);
	}

	.cl-release__header {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.35rem 0.75rem;
	}

	.cl-release__heading {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.3rem 0.6rem;
		margin: 0;
		font-size: 1.02rem;
		font-weight: 800;
		line-height: 1.3;
		color: #f8fafc;
	}

	.cl-release__version {
		padding: 0.1rem 0.45rem;
		font-family: ui-monospace, 'SF Mono', 'Cascadia Code', Menlo, monospace;
		font-size: 0.8rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		color: #fdba74;
		text-decoration: none;
		background: rgba(234, 88, 12, 0.12);
		border: 1px solid rgba(234, 88, 12, 0.35);
		border-radius: 0.3rem;
	}

	.cl-release__version:hover {
		color: #ffffff;
		border-color: #ea580c;
	}

	.cl-release__meta {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		margin: 0;
		font-size: 0.75rem;
		font-weight: 600;
		color: #94a3b8;
		font-variant-numeric: tabular-nums;
	}

	.cl-badge {
		display: inline-block;
		padding: 0.12rem 0.42rem;
		font-size: 0.6rem;
		font-weight: 800;
		line-height: 1.2;
		text-transform: uppercase;
		letter-spacing: 0.07em;
		border-radius: 999px;
	}

	.cl-badge--latest {
		color: #ffffff;
		background: #ea580c;
	}

	.cl-badge--new {
		color: #fdba74;
		background: rgba(234, 88, 12, 0.12);
		border: 1px solid rgba(234, 88, 12, 0.45);
	}

	.cl-release__summary {
		max-width: 72ch;
		margin: 0.6rem 0 0;
		font-size: 0.88rem;
		line-height: 1.55;
		color: #e2e8f0;
	}

	/* Change groups, colour-coded like Keep a Changelog's types */
	.cl-changes {
		--type-color: #94a3b8;
		margin-top: 0.85rem;
	}

	.cl-changes--added {
		--type-color: #4ade80;
	}

	.cl-changes--changed {
		--type-color: #38bdf8;
	}

	.cl-changes--fixed {
		--type-color: #fbbf24;
	}

	.cl-changes--removed {
		--type-color: #f87171;
	}

	.cl-changes--security {
		--type-color: #c084fc;
	}

	.cl-changes__title {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin: 0 0 0.35rem;
		font-size: 0.68rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--type-color);
	}

	.cl-changes__title::before {
		content: '';
		width: 0.45rem;
		height: 0.45rem;
		background: currentColor;
		border-radius: 50%;
	}

	.cl-changes__list {
		display: flex;
		flex-direction: column;
		gap: 0.32rem;
		max-width: 75ch;
		margin: 0;
		padding-inline-start: 1.05rem;
		font-size: 0.85rem;
		line-height: 1.5;
		color: #cbd5e1;
	}

	.cl-changes__list li::marker {
		color: #475569;
	}

	/* Inline content from CHANGELOG.md */
	.cl-prose {
		overflow-wrap: break-word;
	}

	.cl-prose strong {
		font-weight: 700;
		color: #f8fafc;
	}

	.cl-prose code {
		padding: 0.04rem 0.3rem;
		font-family: ui-monospace, 'SF Mono', 'Cascadia Code', Menlo, monospace;
		font-size: 0.86em;
		color: #fde68a;
		background: #0b0d12;
		border: 1px solid #262c38;
		border-radius: 0.25rem;
		overflow-wrap: anywhere;
	}

	.cl-link {
		color: #f97316;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.cl-link:hover {
		color: #fb923c;
	}

	.cl-ref {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		padding: 0 0.38rem;
		font-size: 0.74rem;
		font-weight: 700;
		line-height: 1.45;
		color: #cbd5e1;
		text-decoration: none;
		white-space: nowrap;
		vertical-align: 0.06em;
		background: #181c24;
		border: 1px solid #2e3748;
		border-radius: 999px;
		transition:
			color 0.12s ease,
			border-color 0.12s ease;
	}

	.cl-ref:hover {
		color: #ffffff;
		border-color: #ea580c;
	}

	.cl-ref--pr :global(svg) {
		color: #4ade80;
	}

	.cl-ref--issue :global(svg) {
		color: #fdba74;
	}

	.cl-ref--commit {
		font-family: ui-monospace, 'SF Mono', 'Cascadia Code', Menlo, monospace;
		font-weight: 600;
	}

	.cl-ref--commit :global(svg) {
		color: #94a3b8;
	}

	@media (pointer: coarse) {
		.cl-btn,
		.cl-index__link {
			min-block-size: 2.25rem;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.cl-btn,
		.cl-index__link,
		.cl-ref {
			transition: none;
		}
	}

	@media print {
		.cl-index,
		.cl-hero__actions,
		.cl-since,
		.cl-timeline::before,
		.cl-timeline__item::before {
			display: none !important;
		}

		.cl-body {
			display: block;
		}

		.cl-timeline__item {
			padding: 0;
		}

		.cl-hero,
		.cl-release {
			background: none !important;
			border: 1px solid #cbd5e1 !important;
			break-inside: avoid;
		}

		.cl-page :is(h1, h2, h3, p, li, dt, dd, span, strong, code, a, time) {
			color: #000000 !important;
		}
	}
</style>
