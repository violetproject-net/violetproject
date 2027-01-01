import { error, json } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import { homeGames, sortMethods } from '../../../lib/games';
import { createAuth } from '../../../lib/server/auth';
import { db } from '../../../lib/server/db';
import type { RequestHandler } from './$types';

const HOME_SETTING_KEYS = ['homeSortMethod', 'homeSortDescending', 'homeGameCardSize', 'homeGameOrder', 'homeGameOrderLocked'] as const;
const SYNCED_SETTING_KEYS = [...HOME_SETTING_KEYS, 'switchGameCardSize'] as const;
const ACCOUNT_SETTING_KEYS = [...SYNCED_SETTING_KEYS, 'lang'] as const;
const HOME_GAME_CARD_SIZES = ['tinier', 'tiny', 'smaller', 'small', 'medium', 'large', 'larger', 'largest'];
const SORT_METHODS = new Set(sortMethods.map((method) => method.value));
const HOME_GAME_SLUGS = new Set(homeGames.map((game) => game.slug));
const SETTINGS_TABLE = process.env.YNO_SETTINGS_TABLE || 'settings';
if (!/^[A-Za-z0-9_]+$/.test(SETTINGS_TABLE)) throw new Error('Invalid YNO_SETTINGS_TABLE');
const SETTINGS_TABLE_SQL = sql.raw(`\`${SETTINGS_TABLE}\``);

type SettingRow = { skey: string; sval: unknown };

function rows(result: unknown): SettingRow[] {
	if (Array.isArray(result)) {
		if (Array.isArray(result[0])) return result[0] as SettingRow[];
		return result as SettingRow[];
	}
	const resultRows = (result as { rows?: SettingRow[] } | null)?.rows;
	return Array.isArray(resultRows) ? resultRows : [];
}

async function runDb<T>(operation: () => Promise<T>): Promise<T> {
	try {
		return await operation();
	} catch (e) {
		console.error('[settings] database error:', e);
		throw error(503, 'settings unavailable');
	}
}

async function requireUserId(request: Request) {
	const session = await createAuth().api.getSession({ headers: request.headers });
	const uid = (session?.user as { id?: unknown } | null)?.id;
	if (!uid) throw error(401, 'login required');
	return String(uid);
}

function normalizeSetting(key: string, value: unknown): string | null {
	switch (key) {
		case 'homeSortMethod':
			return typeof value === 'string' && SORT_METHODS.has(value) ? value : null;
		case 'homeSortDescending':
		case 'homeGameOrderLocked':
			if (value === true || value === '1') return '1';
			if (value === false || value === '') return '';
			return null;
		case 'homeGameCardSize':
		case 'switchGameCardSize':
			return typeof value === 'string' && HOME_GAME_CARD_SIZES.includes(value) ? value : null;
		case 'homeGameOrder': {
			let parsed = value;
			if (typeof parsed === 'string') {
				try {
					parsed = JSON.parse(parsed);
				} catch {
					return null;
				}
			}
			if (!Array.isArray(parsed) || parsed.length > HOME_GAME_SLUGS.size) return null;
			const seen = new Set<string>();
			const order: string[] = [];
			for (const slug of parsed) {
				if (typeof slug !== 'string' || !HOME_GAME_SLUGS.has(slug) || seen.has(slug)) return null;
				seen.add(slug);
				order.push(slug);
			}
			for (const game of homeGames) {
				if (!seen.has(game.slug)) order.push(game.slug);
			}
			const normalized = JSON.stringify(order);
			return normalized.length <= 2048 ? normalized : null;
		}
		default:
			return null;
	}
}

export const GET: RequestHandler = async ({ request }) => {
	const uid = await requireUserId(request);
	const keys = sql.join(ACCOUNT_SETTING_KEYS.map((key) => sql`${key}`), sql`, `);
	const result = await runDb(() =>
		db.execute(sql`SELECT skey, sval FROM ${SETTINGS_TABLE_SQL} WHERE uuid = ${uid} AND skey IN (${keys})`)
	);
	const settings = Object.fromEntries(
		rows(result).map((row) => [String(row.skey), String(row.sval ?? '')])
	);
	return json({ settings });
};

export const POST: RequestHandler = async ({ request }) => {
	const uid = await requireUserId(request);
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'invalid JSON');
	}
	if (!body || typeof body !== 'object' || Array.isArray(body)) throw error(400, 'invalid settings');

	const entries = Object.entries(body as Record<string, unknown>);
	const changes: Array<[typeof SYNCED_SETTING_KEYS[number], string]> = [];
	for (const [key, value] of entries) {
		if (!(SYNCED_SETTING_KEYS as readonly string[]).includes(key)) throw error(400, 'unsupported setting');
		const normalized = normalizeSetting(key, value);
		if (normalized === null) throw error(400, `invalid ${key}`);
		changes.push([key as (typeof SYNCED_SETTING_KEYS)[number], normalized]);
	}

	for (const [key, value] of changes) {
		await runDb(() =>
			db.execute(sql`INSERT INTO ${SETTINGS_TABLE_SQL} (uuid, skey, sval) VALUES (${uid}, ${key}, ${value})
				ON DUPLICATE KEY UPDATE sval = VALUES(sval)`)
		);
	}
	return json({ ok: true });
};
