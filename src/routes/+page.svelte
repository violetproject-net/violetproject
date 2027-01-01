
<script lang="ts">
    import { getContext, onMount } from "svelte";
    import { flip } from "svelte/animate";
     import { refreshAll } from "$app/navigation";
     import GamePopup from "../lib/components/GamePopup.svelte";
     import CreditsPopup from "../lib/components/CreditsPopup.svelte";
     import { t, initI18n, setLang, langs, currentLang } from "../lib/i18n.svelte";
     import { homeGames, gameBySlug, sortMethods } from "../lib/games";
     import { gameDetails, gameSlides, getGameReleaseDate, getGameUpdateDate } from "../lib/gameDetails";
     import { GameSettings } from "../lib/gamepage/settings.svelte";
    import { fade, fly, scale } from "svelte/transition";
    import { cubicOut, expoInOut, expoOut, quadOut, sineInOut, sineOut } from 'svelte/easing';

     const { openLogin } = getContext<{ openLogin: () => void }>("authControl");

     let { data } = $props();
     let displayName = $derived((data?.displayName ?? "").replace(/[^a-zA-Z0-9._]/g, "").slice(0, 22));
     const settings = new GameSettings();
     const HOME_SETTING_KEYS = ['homeSortMethod', 'homeSortDescending', 'homeGameCardSize', 'homeGameOrder', 'switchGameCardSize', 'homeGameOrderLocked'] as const;
     let isLoggingOut = $state(false);
     let openGame: string | null = $state(null);
     let creditsOpen = $state(false);
     let onlineCounts: Record<string, number> = $state({});
     let featuredName = $state("");
     let accountSettingsReady = $state(false);
     let languageReady: Promise<void> = Promise.resolve();
     let draggedGameSlug: string | null = $state(null);
     let suppressGameClickUntil = 0;
     const gameCardNameSizes = { tinier: 16, tiny: 19, smaller: 23, small: 27, medium: 32, large: 38, larger: 45, largest: 56 };

     function syncSettings(part: Record<string, unknown>) {
         const changes: Record<string, unknown> = {};
         for (const key of HOME_SETTING_KEYS) {
             if (key in part) changes[key] = part[key];
         }
         if (!Object.keys(changes).length) return;
         void fetch('/api/settings', {
                 method: 'POST',
                 headers: { 'Content-Type': 'application/json' },
                 credentials: 'same-origin',
                 body: JSON.stringify(changes)
         }).then((response) => {
             if (!response.ok) throw new Error(`Settings sync failed (${response.status})`);
         }).catch((error) => console.error('Failed to sync account settings', error));
     }

     async function loadAccountSettings(signal: AbortSignal) {
         try {
             await languageReady;
             if (signal.aborted) return;
             const languageBeforeRequest = currentLang();
             const response = await fetch('/api/settings', { signal, credentials: 'same-origin' });
             if (!response.ok) throw new Error(`Settings load failed (${response.status})`);
             const payload = await response.json();
             if (signal.aborted) return;
             const saved = payload?.settings;
             if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
                 throw new Error('Settings response was invalid');
             }
             const local = settings.snapshot();
             settings.applyFromServer(saved);
             if (typeof saved.lang === 'string' && currentLang() === languageBeforeRequest && saved.lang !== languageBeforeRequest) {
                 await setLang(saved.lang);
             }
             const missing: Record<string, unknown> = {};
             for (const key of HOME_SETTING_KEYS) {
                 if (!(key in saved)) missing[key] = local[key];
             }
             syncSettings(missing);
             settings.flush(syncSettings);
             accountSettingsReady = true;
         } catch (error) {
             if (!signal.aborted) console.error('Failed to load account settings', error);
         }
     }
     let homeGamesFiltered = $derived.by(() => {
        // this is what happens when severe laziness
        // and frustration completel takes over
        let list = (() => {
            switch (settings.homeSortMethod) {
                case "dateAdded":
                    // Man it is already sorted this way
                    return homeGames.slice(); // just a weird way to copy the array
                case "lastUpdate":
                    return homeGames.toSorted((a, b) => {
                        const gameA = gameDetails[a.slug];
                        const gameB = gameDetails[b.slug];

                        const dateA = getGameUpdateDate(gameA) || getGameReleaseDate(gameA);
                        const dateB = getGameUpdateDate(gameB) || getGameReleaseDate(gameB);
                        return dateB.getTime() - dateA.getTime();
                    });
                case "releaseDate":
                    return homeGames.toSorted((a, b) => {
                        const gameA = gameDetails[a.slug];
                        const gameB = gameDetails[b.slug];

                        const dateA = getGameReleaseDate(gameA);
                        const dateB = getGameReleaseDate(gameB);
                        return dateB.getTime() - dateA.getTime();
                    });
                case "name":
                    return homeGames.toSorted((a, b) => {
                        return a.name.localeCompare(b.name);
                    });
                case "authors":
                    return homeGames.toSorted((a, b) => {
                        // this is sort of botched, it will probably
                        // not sort in the way people expect it to
                        // (at least in some cases probably)
                        // just compares that string homeGamesand said string can
                        // literally be anything so if the behavior of
                        // this needs to be updated then Do so ,   :pwease:
                        const gameA = gameDetails[a.slug];
                        const gameB = gameDetails[b.slug];

                        if (!gameA.madeBy || !gameB.madeBy) {
                            return -99999999999;
                        }

                        return gameA.madeBy.localeCompare(gameB.madeBy);
                    });
                case "playerCount":
                    return homeGames.toSorted((a, b) => {
                        const onlineA = onlineCounts[a.slug] || 0;
                        const onlineB = onlineCounts[b.slug] || 0;

                        return onlineB - onlineA;
                    });
                case "custom": {
                    const order = new Map(settings.homeGameOrder.map((slug, index) => [slug, index]));
                    return homeGames.toSorted((a, b) =>
                        (order.get(a.slug) ?? homeGames.length) - (order.get(b.slug) ?? homeGames.length)
                    );
                }
                default:
                    console.error(`[violetproject] invalid sort method broski ${settings.homeSortMethod}`);
                    return homeGames;
            }
        })();

       if (settings.homeSortMethod !== "custom" && !settings.homeSortDescending) {
            list.reverse();
        }
        return list;
     });

     function moveGame(sourceSlug: string, targetSlug: string, insertAfter: boolean) {
        if (settings.homeSortMethod !== "custom" || settings.homeGameOrderLocked || sourceSlug === targetSlug) return;
        const fromIndex = settings.homeGameOrder.indexOf(sourceSlug);
        if (fromIndex < 0 || !settings.homeGameOrder.includes(targetSlug)) return;

        const nextOrder = [...settings.homeGameOrder];
        nextOrder.splice(fromIndex, 1);
        const targetIndex = nextOrder.indexOf(targetSlug) + Number(insertAfter);
        if (targetIndex === fromIndex) return;
        nextOrder.splice(targetIndex, 0, sourceSlug);
        settings.homeGameOrder = nextOrder;
    }

     function handleGameClick(slug: string) {
        if (draggedGameSlug || performance.now() < suppressGameClickUntil) return;
        openGame = slug;
    }

     function handleGameDragStart(event: DragEvent, slug: string) {
        if (settings.homeSortMethod !== "custom" || settings.homeGameOrderLocked) {
            event.preventDefault();
            return;
        }
        draggedGameSlug = slug;
        suppressGameClickUntil = performance.now() + 500;
        if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", slug);
        }
    }

    function handleGameDragOver(event: DragEvent, targetSlug: string) {
       if (settings.homeSortMethod !== "custom" || settings.homeGameOrderLocked) return;
       event.preventDefault();
       if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
       if (!draggedGameSlug || draggedGameSlug === targetSlug) return;
       const card = event.currentTarget;
       if (!(card instanceof HTMLElement)) return;
       moveGame(draggedGameSlug, targetSlug, event.clientX >= card.getBoundingClientRect().left + card.offsetWidth / 2);
    }

     function handleGameDrop(event: DragEvent, targetSlug: string) {
        if (settings.homeSortMethod !== "custom" || settings.homeGameOrderLocked) return;
        event.preventDefault();
        const sourceSlug = draggedGameSlug ?? event.dataTransfer?.getData("text/plain");
         const card = event.currentTarget;
         if (sourceSlug && card instanceof HTMLElement) {
             moveGame(sourceSlug, targetSlug, event.clientX >= card.getBoundingClientRect().left + card.offsetWidth / 2);
         }
    }

    function handleGameDragEnd() {
        draggedGameSlug = null;
         suppressGameClickUntil = performance.now() + 500;
    }

     let intro = $state(true);

     $effect(() => {
         const slug = data?.featured?.slug ?? "";
         if (!slug) return;
         const fallback = data?.featured?.name || homeGames.find((g) => g.slug === slug)?.name || slug;
         featuredName = fallback;
         const lang = currentLang();
         let alive = true;
         void (async () => {
             const read = async (url: string) => {
                 try {
                     const r = await fetch(url, { cache: "no-store" });
                     if (!r.ok) return "";
                     const j = await r.json();
                     return j && typeof j.game === "string" ? j.game : "";
                 } catch {
                     return "";
                 }
             };
             const tr = await read(`/locations/${slug}_${encodeURIComponent(lang)}.json`);
             const base = tr ? "" : await read(`/locations/${slug}.json`);
             if (alive) featuredName = tr || base || fallback;
         })();
         return () => {
             alive = false;
         };
     });

     function statsUrl() {
         try {
             if (typeof location !== "undefined" && location.protocol === "https:") {
                 return `wss://${location.host}/connect/online`;
             }
         } catch {}
         return `ws://localhost:8001/connect/online`;
     }

    // reworked
    function fitCaption(node: HTMLElement, opts: { max?: number; min?: number } = {}) {
        const max = opts.max ?? 23;
        const min = opts.min ?? 10;
        let raf = 0;

        const measure = () => {
            const parent = node.parentElement;
            const parentStyle = parent ? getComputedStyle(parent) : null;
            const available = parent && parentStyle
                ? parent.clientWidth - parseFloat(parentStyle.paddingLeft) - parseFloat(parentStyle.paddingRight)
                : node.clientWidth;

            node.style.fontSize = `${max}px`;
            let size = max;

            if (node.scrollWidth > available) {
                let lo = min;
                let hi = max;
                while (lo < hi) {
                    const mid = Math.ceil((lo + hi) / 2);
                    node.style.fontSize = `${mid}px`;
                    if (node.scrollWidth <= available) 
                        lo = mid;
                    else 
                        hi = mid - 1;
                }
                size = lo;
            }

            node.style.fontSize = `${size}px`;
        };

        const schedule = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(measure);
        };

        measure();

        let ro: ResizeObserver | null = null;
        try {
            ro = new ResizeObserver(schedule);
            ro.observe(node.parentElement ?? node);
        } catch {}

        try {
            void document.fonts?.ready.then(measure); // re-measure after webfonts load
        } catch {}

        return {
            update() { measure(); },
            destroy() {
                cancelAnimationFrame(raf);
                try { ro?.disconnect(); } catch {}
            }
        };
    }
     let countsLive = $state(false);

     onMount(() => {
        settings.load();
        // limbillion: This is a weird little fix for intro animations re-playing when the dom changes
        // like when you change the sorting option, if you sort immediately while loading
        // the site and you are still in the grace period you will still briefly see the intro start over,
        // but it curbs it at least a little bit
        
        setTimeout(() => {
            intro = false;
        }, 2500);
         languageReady = initI18n();
         let statsWs: WebSocket | null = null;
         let statsTimer: ReturnType<typeof setInterval> | null = null;
         const poll = () => {
             try {
                 if (statsWs && statsWs.readyState === 1) {
                     statsWs.send(JSON.stringify({ t: "online" }));
                 } else {
                     openStats();
                 }
             } catch {}
         };
         const openStats = () => {
             try { statsWs?.close(); } catch {}
             try {
                 const ws = new WebSocket(statsUrl());
                 statsWs = ws;
                 ws.onmessage = (ev) => {
                     let m: any;
                     try { m = JSON.parse(ev.data); } catch { return; }
                     if (!m || m.t !== "online") return;
                     const g = (m.games && typeof m.games === "object" ? m.games : {}) as Record<string, unknown>;
                     const next: Record<string, number> = {};
                     for (const [k, v] of Object.entries(g)) next[k] = Number(v) || 0;
                     onlineCounts = next;
                     countsLive = true;
                 };
                 ws.onclose = () => {
                     if (statsWs !== ws) return;
                     statsWs = null;
                     statsTimer = setTimeout(openStats, 15000);
                 };
                 ws.onerror = () => {
                     try { ws.close(); } catch {}
                 };
                 ws.onopen = () => poll();
             } catch {}
         };
         openStats();
         statsTimer = setInterval(poll, 20000);
         return () => {
             try { statsWs?.close(); } catch {}
             statsWs = null;
             if (statsTimer) clearInterval(statsTimer);
             statsTimer = null;
         };
     });

     $effect(() => settings.persist());
     $effect(() => settings.trackChanges(!!displayName && accountSettingsReady, syncSettings));
     $effect(() => {
         const nick = displayName;
         accountSettingsReady = false;
         if (!nick) {
             return;
         }
         const controller = new AbortController();
         void loadAccountSettings(controller.signal);
         return () => controller.abort();
     });

     async function handleLogout() {
         isLoggingOut = true;

         try {
             const response = await fetch("/api/auth/sign-out", {
                 method: "POST",
                 headers: { "Content-Type": "application/json" },
                 credentials: "same-origin",
                 body: JSON.stringify({})
             });

             if (!response.ok) {
                 throw new Error(`Logout failed with status ${response.status}`);
             }

             await refreshAll();
         } catch (error) {
             console.error("Logout request failed", error);
         } finally {
             isLoggingOut = false;
         }
     }
</script>
<title>Violetproject</title>
<div class="home-page">
<div class="auth-bar">
    {#if data.displayName}
        <span>{t('auth.loggedInAs', 'Logged in as {name}', { name: data.displayName })}</span>
    {:else}
        <span>{t('auth.notLoggedIn', 'Not logged in')}</span>
    {/if}
    {#if data.displayName}
        <button class="login-button" onclick={handleLogout} disabled={isLoggingOut}>
            {isLoggingOut ? t('auth.loggingOut', 'Logging out...') : t('auth.logOut', 'Log out')}
        </button>
    {:else}
        <button class="login-button" onclick={openLogin}>{t('auth.logIn', 'Log in')}</button>
    {/if}
</div>

<div class="top-left">
    <!-- its inside of a "top-left" element now so it displays in an array list -->
    <!-- so you can just add more dropdowns or things here without having -->
    <!-- to fiddle with the freaking css positioning and shit yourself-->
    <div class="lang-bar">
        <select value={currentLang()} onchange={(e) => setLang(e.currentTarget.value)} aria-label={t('home.language', 'Language')}>
            {#each langs() as l (l.code)}
                <option value={l.code}>{l.name}</option>
            {/each}
        </select>
    </div>
    <div class="lang-bar">
    <div class="sort">
        <select bind:value={settings.homeSortMethod} aria-label={t('home.sortGames', 'Sort games')}>
            {#each sortMethods as method (method.value)}
                <option value={method.value}>{t(method.key, method.fallback)}</option>
            {/each}
        </select>
        <!-- this looks like fucking garbage! i apparently suck at graphic design so be my guest and find a better way to do it-->
        <button
            class="sort-btn"
            onclick={() => {
                if (settings.homeSortMethod === "custom") settings.homeGameOrderLocked = !settings.homeGameOrderLocked;
                else settings.homeSortDescending = !settings.homeSortDescending;
            }}
            aria-label={settings.homeSortMethod === "custom"
                ? t(settings.homeGameOrderLocked ? 'home.unlockGameOrder' : 'home.lockGameOrder', settings.homeGameOrderLocked ? 'Unlock custom order' : 'Lock custom order')
                : t('home.sortOrder', 'Sort order')}
            aria-pressed={settings.homeSortMethod === "custom" ? settings.homeGameOrderLocked : undefined}
        >
            {#if settings.homeSortMethod === "custom"}
                {#if settings.homeGameOrderLocked}
                    <img src="img/home/lock.svg" alt=""/>
                {:else}
                    <img src="img/home/unlock.svg" alt=""/>
                {/if}
            {:else}
                <img src={settings.homeSortDescending ? "img/home/descend.svg" : "img/home/ascend.svg"} alt=""/>
            {/if}
        </button>
     </div>
    </div>
    <div class="lang-bar">
        <select bind:value={settings.homeGameCardSize} aria-label={t('home.gameCardSize', 'Game card size')}>
            <option value="tinier">{t('home.gameCardSizeTinier', 'Tinier')}</option>
            <option value="tiny">{t('home.gameCardSizeTiny', 'Tiny')}</option>
            <option value="smaller">{t('home.gameCardSizeSmaller', 'Smaller')}</option>
            <option value="small">{t('home.gameCardSizeSmall', 'Small')}</option>
            <option value="medium">{t('home.gameCardSizeMedium', 'Medium')}</option>
            <option value="large">{t('home.gameCardSizeLarge', 'Large')}</option>
            <option value="larger">{t('home.gameCardSizeLarger', 'Extra Large')}</option>
            <option value="largest">{t('home.gameCardSizeLargest', 'Largest')}</option>
        </select>
    </div>
</div>

 <img class="vp-logo intro-fadein" src="img/home/violetproject.png" alt="">
    <b class="intro-fadein" style="margin-bottom: 5px;--intro-delay: 0.1s">{t('home.tagline1', 'A Yume Nikki fangame online multiplayer hosting project')}</b>
    {#if data.featured?.slug}
        <b class="intro-fadein" style="margin-bottom: 5px;--intro-delay: 0.5s">{t('home.featured', "Today's featured ynfg:")} <a href={`./${data.featured.slug}`} style="color: #9e59f3">{featuredName || data.featured.name}</a></b>
    {/if}
    <div class="image-container" class:drag-active={draggedGameSlug !== null} class:tinier={settings.homeGameCardSize === "tinier"} class:tiny={settings.homeGameCardSize === "tiny"} class:smaller={settings.homeGameCardSize === "smaller"} class:small={settings.homeGameCardSize === "small"} class:medium={settings.homeGameCardSize === "medium"} class:large={settings.homeGameCardSize === "large"} class:larger={settings.homeGameCardSize === "larger"} class:largest={settings.homeGameCardSize === "largest"}>
        {#each homeGamesFiltered as g (g.slug)}
            <button
                type="button"
                class="caption-container"
                animate:flip={{ duration: 180, easing: cubicOut }}
                class:intro
                class:opened={openGame === g.slug}
                class:dragging={draggedGameSlug === g.slug}
                draggable={settings.homeSortMethod === "custom" && !settings.homeGameOrderLocked}
                onclick={() => handleGameClick(g.slug)}
                ondragstart={(event) => handleGameDragStart(event, g.slug)}
                ondragover={(event) => handleGameDragOver(event, g.slug)}
                ondrop={(event) => handleGameDrop(event, g.slug)}
                ondragend={handleGameDragEnd}
                aria-label={g.name}
            >
                <img src={`img/game/${g.slug}.png`} alt="" draggable="false">
                <span class="game-card-info">
                    <span class="image-text" class:intro use:fitCaption={{ max: gameCardNameSizes[settings.homeGameCardSize] }}>{g.name}</span>
                    <span class="online-count" class:intro>{!countsLive ? t('home.onlineUnknown', 'online: …') : t('home.online', 'online: {n}', { n: onlineCounts[g.slug] ?? 0 })}</span>
                </span>
            </button>
        {/each}
    </div>
    
    <footer class="site-footer">
        <div class="image-container-links intro-fadein" style="--intro-delay: 0.6s">
            <a href="https://discord.gg/nGWZyKe43C">
                <img src="img/home/discord.svg" alt="" />
            </a>
            <a href="https://ko-fi.com/violetsitas">
                <img src="img/home/kofi.svg" alt="" />
            </a>
            <a href="https://github.com/violetproject-net">
                <img src="img/home/github.svg" alt="" />
            </a>
            <a href="https://bsky.app/profile/violetproject.bsky.social">
                <img src="img/home/bsky.svg" alt="" />
            </a>
        </div>

        <div class="permsrow intro-fadein" style="--intro-delay: 0.7s">
            <button class="permstext" onclick={() => window.open('https://drive.google.com/drive/folders/1H-aPM1l7RiVluHl_9ybsD2La_L-0mYgj', '_blank')}>{t('home.perms', 'All games hosted with explicit authorization by the developers :3')}</button>
        </div>

        <div class="creditsrow intro-fadein" style="--intro-delay: 0.7s">
            <button type="button" class="creditstext" onclick={() => window.open('https://violetproject.net/privacy', '_blank')}>{t('home.privacy', 'Privacy Policy')}</button>
            <button type="button" class="creditstext" onclick={() => (creditsOpen = true)}>{t('home.credits', 'Credits :3')}</button>
        </div>
    </footer>

    {#if openGame && gameDetails[openGame]}
        <GamePopup
            title={gameBySlug(openGame)?.name ?? openGame}
            playHref={`/${openGame}`}
            details={gameDetails[openGame]}
            slides={gameSlides[openGame]}
            onClose={() => (openGame = null)}
        />
    {/if}
    <CreditsPopup open={creditsOpen} onClose={() => (creditsOpen = false)} />
</div>


<style>
:global(body, html) {
    user-select: text;
    scrollbar-width: none;
    min-width: min-content;
    min-height: min-content;
    margin: 0;
    height: 100%;
    background-color: #0d0614;
    display: flex;
    flex-direction: column;
    min-height: 100vh;
    background: repeating-linear-gradient( -45deg, #0d0614 0px, #0d0614 5px, #25102f 25px, #25102f 11px, #0d0614 25px );
  }

.home-page {
    display: flex;
    flex-direction: column;
    min-height: 100vh;
}

.site-footer {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: 100%;
    box-sizing: border-box;
    margin-top: auto;
    padding: 24px;
}

::selection {
color: #dcbfff;
background-color: #8d30ff;
}

.vp-logo {
    width: 35%; 
    height: auto;
    margin-top: 40px; 
    align-self: center;
    image-rendering: pixelated; 
    user-select: none;
}

.intro-fadein {
    transition: opacity 1s;
    transition-delay: var(--intro-delay);

    @starting-style {
        opacity: 0;
    }
}

h1 {
    color: violet;
    font-family: 'BIZ UDGothic';
    letter-spacing: -0.02em;
    text-align: center;
    text-shadow: 2px 2px 5px #886e8a;
    user-select: none;
    font-weight: bolder;
    letter-spacing: -0.05em;
}
b {
    display: block;
    color: lavender;
    font-family: 'Josefin Sans', sans-serif;
    text-align: center;
    text-shadow: 2px 2px 5px #886e8a;
}
p {
    color: lavender;
    font-family: 'Josefin Sans', sans-serif;
    text-align: center;
    font-size: 25px;
    letter-spacing: -0.02em;
    stroke: lavenderblush;
    text-shadow: 2px 2px 5px #886e8a;
}
.top-left {
    position: fixed;
    top: 0.75rem;
    left: 1rem;
    z-index: 3;
    display: flex;
    align-items: center;
    flex-direction: column;

    gap: 6px;
}
.lang-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
}

.lang-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    user-select: none;
}

.sort {
    display: flex;
    align-items: stretch;
    gap: 0; 
}

.lang-bar select {
    background: #24102f;
    color: lavender;
    border: 2px solid #c084fc;
    padding: 0.35rem 0.5rem;
    font-family: 'Josefin Sans', sans-serif;
    font-size: 14px;
    cursor: pointer;
    height: 36px;
    box-sizing: border-box;
}

.sort .sort-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    background: #24102f;
    border: 2px solid #c084fc;
    border-left: none;
    padding: 2px 6px;
    margin: 0;
    height: 36px;
    min-width: 42px;
    box-sizing: border-box;
    color: #ecd5e3;
    cursor: pointer;
}

.sort .sort-btn img {
    height: 24px;
    width: auto;
    display: block;
}

.auth-bar {
    position: fixed;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.75rem;
    width: 100%;
    user-select: none;
    box-sizing: border-box;
    padding: 0.75rem 1rem;
    color: lavender;
    font-family: 'Josefin Sans', sans-serif;
}
.auth-bar span {
    font-size: 1rem;
}
.login-button {
    border: 2px solid #c084fc;
    border-radius: 0;
    padding: 0.5rem 0.9rem;
    background: #7e22ce;
    color: white;
    cursor: pointer;
}
.image-container {
    --card-width: 150px;
    --card-name-size: 23px;
    --card-online-size: 14px;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 20px;
    padding: 0 24px 24px;
    box-sizing: border-box;
    user-select: none;
}

.image-container.medium {
    --card-width: 220px;
    --card-name-size: 32px;
    --card-online-size: 19px;
}

.image-container.tinier {
    --card-width: 90px;
    --card-name-size: 16px;
    --card-online-size: 10px;
}

.image-container.tiny {
    --card-width: 120px;
    --card-name-size: 19px;
    --card-online-size: 12px;
}

.image-container.smaller {
    --card-width: 150px;
    --card-name-size: 23px;
    --card-online-size: 14px;
}

.image-container.small {
    --card-width: 180px;
    --card-name-size: 27px;
    --card-online-size: 16px;
}

.image-container.large {
    --card-width: 270px;
    --card-name-size: 38px;
    --card-online-size: 23px;
}

.image-container.larger {
    --card-width: 330px;
    --card-name-size: 45px;
    --card-online-size: 27px;
}

.image-container.largest {
    --card-width: 400px;
    --card-name-size: 56px;
    --card-online-size: 32px;
}

.image-container img {
        max-width: 100%;
        height: auto;
    }


.image-container-links {
    display: flex;
    justify-content: center;
    user-select: none;
}
    .image-container-links img {
        height: 60px;
        width: auto;
        padding: 10px;
        transform-origin: center;
        transition: transform 180ms ease-out;
    }
    .image-container-links a:hover img,
    .image-container-links a:focus-visible img {
        transform: scale(1.1);
    }
.caption-container {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    width: var(--card-width);
    box-sizing: border-box;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: center;
    cursor: pointer;
    flex-shrink: 0;
    user-select: none;
    transform-origin: center;
    transition: transform 180ms ease-out;
}
.caption-container:hover,
.caption-container:focus-within {
    transform: scale(1.1);
    z-index: 1;
}

.caption-container.opened,
.caption-container.opened:hover,
.caption-container.opened:focus-within {
    transform: none;
    z-index: auto;
}

.caption-container:active {
    transform: none;
    z-index: auto;
}

.image-container.drag-active .caption-container:hover,
.image-container.drag-active .caption-container:focus-visible {
    transform: none;
    z-index: auto;
}

.image-container.drag-active .caption-container.dragging {
    transform: none;
    z-index: 1;
    opacity: 1;
}

.caption-container[draggable="true"] {
    cursor: grab;
}

.caption-container[draggable="true"]:active {
    cursor: grabbing;
}

.caption-container.dragging {
    opacity: 1;
}
.caption-container.intro {
    /* for special easing you have to do this Sizuku ass nonsense manually */
    /* https://easings.net is the best site ever */
    transition: opacity 1s cubic-bezier(0.33, 1, 0.68, 1), translate 1s cubic-bezier(0.33, 1, 0.68, 1), transform 180ms ease-out;
    /* sibling-index is brand new so it probably might not work on some random ass browsers */
    /* but at the moment it is baseline in all the major browsers so who cares for now zzz */
    transition-delay: calc(0.02s * sibling-index()), calc(0.02s * sibling-index()), 0s;

    @starting-style {
        opacity: 0;
        translate: 0 8px;
    }
}

@media (prefers-reduced-motion: reduce) {
    .caption-container {
        transition: none;
    }
    .caption-container img {
        transition: none;
    }
    .game-card-info {
        transition: none;
    }
    .image-container-links img {
        transition: none;
    }
    .permstext,
    .creditstext {
        transition: none;
    }
    .caption-container.intro {
        /* only drop fading in, as far as i know this is more liable */
        transition-property: opacity;
    }
}
    .permsrow {
        display: flex;
        justify-content: center;
        margin: 0;
    }
    .permstext {
        background: none;
        border: 0;
        padding: 0;
        color: lavender;
        font-family: 'Josefin Sans', sans-serif;
        font-size: 20px;
        cursor: pointer;
    }
    .creditsrow {
        display: flex;      
        gap: 10px;     
        justify-content: center;
        margin: 0;
    }

    .creditstext {
        background: none;
        border: 0;
        padding: 0;
        cursor: pointer;
        color: #9e59f3;
        font-family: 'Josefin Sans', sans-serif;
        font-size: 20px;
        font-weight: bolder;
    }

    .permstext,
    .creditstext {
        transform-origin: center;
        transition: transform 180ms ease-out;
    }

    .permstext:hover,
    .permstext:focus-visible,
    .creditstext:hover,
    .creditstext:focus-visible {
        transform: scale(1.1);
    }

    .caption-container img {
        display: block;
        width: var(--card-width);
        height: auto;
        max-width: none;
        image-rendering: pixelated;
        transition: filter 180ms ease-out;
    }

    .caption-container:hover img,
    .caption-container:focus-visible img,
    .caption-container.opened img {
        filter: drop-shadow(2px 0 0 #c084fc) drop-shadow(-2px 0 0 #c084fc) drop-shadow(0 2px 0 #c084fc) drop-shadow(0 -2px 0 #c084fc);
    }

    .image-container.drag-active .caption-container:hover img,
    .image-container.drag-active .caption-container:focus-visible img {
        filter: none;
    }

    .image-container.drag-active .caption-container.dragging img {
        filter: drop-shadow(2px 0 0 #c084fc) drop-shadow(-2px 0 0 #c084fc) drop-shadow(0 2px 0 #c084fc) drop-shadow(0 -2px 0 #c084fc);
    }

    .game-card-info {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
        width: 100%;
        box-sizing: border-box;
        margin-top: 4px;
        padding: 0.35rem 0.5rem;
        border: 2px solid #c084fc;
        background: #24102f;
        transition: background-color 180ms ease-out;
    }

    .caption-container:hover .game-card-info,
    .caption-container:focus-visible .game-card-info,
    .caption-container.opened .game-card-info {
        background-color: #c084fc;
    }

    .caption-container:hover .game-card-info span,
    .caption-container:focus-visible .game-card-info span,
    .caption-container.opened .game-card-info span {
        color: #24102f;
        text-shadow: none;
    }

    .image-container.drag-active .caption-container:hover .game-card-info,
    .image-container.drag-active .caption-container:focus-visible .game-card-info {
        background: #24102f;
    }

    .image-container.drag-active .caption-container:hover .game-card-info span,
    .image-container.drag-active .caption-container:focus-visible .game-card-info span {
        color: inherit;
        text-shadow: inherit;
    }

    .image-container.drag-active .caption-container.dragging .game-card-info {
        background: #c084fc;
    }

    .image-container.drag-active .caption-container.dragging .game-card-info span {
        color: #24102f;
        text-shadow: none;
    }

    .caption-container .image-text {
        margin: 0;
        text-align: center;
        white-space: nowrap;
        font-size: var(--card-name-size);
    }
    .caption-container .online-count {
        margin: 0;
        text-align: center;
        font-size: var(--card-online-size);
        opacity: 0.8;
    }

    .caption-container .image-text.intro {
        transition: opacity 1s cubic-bezier(0.33, 1, 0.68, 1);
        /* sibling-index is brand new so it probably might not work on some random ass browsers */
        /* but at the moment it is baseline in all the major browsers so who cares for now zzz */
        transition-delay: calc(0.1s + (0.02s * sibling-index()));

        @starting-style {
            opacity: 0;
        }
    }

    .caption-container .online-count.intro {
        transition: opacity 1s cubic-bezier(0.33, 1, 0.68, 1);
        /* sibling-index is brand new so it probably might not work on some random ass browsers */
        /* but at the moment it is baseline in all the major browsers so who cares for now zzz */
        transition-delay: calc(0.2s + (0.02s * sibling-index()));

        @starting-style {
            opacity: 0;
        }
    }

    .login-button {
        background-color: violet;
        color: white;
        border: none;
        padding: 10px 20px;
        font-size: 16px;
        cursor: pointer;
        border-radius: 5px;
        margin-bottom: 10px;
        margin-left: 20px;
    }
    span {
        margin-top: -10px;
    color: lavender;
    font-family: 'Josefin Sans', sans-serif;
    letter-spacing: -0.02em;
    stroke: lavenderblush;
    text-shadow: 2px 2px 5px #886e8a;
    }
</style>
