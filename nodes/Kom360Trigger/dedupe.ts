/** Clés déjà émises, avec l'instant où on les a vues pour la dernière fois (ms). */
export type SeenMap = Record<string, number>;

/** Une clé absente des réponses depuis 7 jours est oubliée : la mémoire reste bornée. */
export const SEEN_TTL_MS = 7 * 24 * 3600 * 1000;

/**
 * Sépare les éléments jamais émis (clé inconnue) des autres, et rend la
 * nouvelle mémoire : chaque clé présente est rafraîchie, les vieilles tombent.
 */
export function selectNew<T extends { key: string }>(
	candidates: T[],
	previous: SeenMap,
	now: number,
): { fresh: T[]; seen: SeenMap } {
	const seen: SeenMap = {};
	for (const [k, at] of Object.entries(previous)) if (now - at < SEEN_TTL_MS) seen[k] = at;
	const fresh: T[] = [];
	for (const c of candidates) {
		if (!(c.key in seen) && !fresh.some((f) => f.key === c.key)) fresh.push(c);
		seen[c.key] = now;
	}
	return { fresh, seen };
}
