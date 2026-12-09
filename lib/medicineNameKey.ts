// One medicine name's key, shared by the visit summary's server (supabase/functions/summarize-
// visit/proposals.ts, which dedupes its proposals by it) and the phone (lib/visitProposals.ts,
// which matches a proposal to a course on record by it). One function, so the two can never
// disagree about whether "Apoquel." and " apoquel" are the same name (C-34).
//
// CLASS A ONLY (the canonical keys rule, docs/nyx-multi-protein-requirements.md §10 D3a): case,
// accents, spacing, apostrophe spelling and edge punctuation. Never an abbreviation or a synonym:
// "Pred" is not "prednisolone" here, so a summary that says "Pred" never resolves to a course
// named prednisolone (round 7, G1). Convergent: nameKey(nameKey(x)) === nameKey(x), pinned by a
// property test. Imports nothing, so an Edge Function can take it.

export function medicineNameKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;:'"()-]+|[\s.,;:'"()-]+$/g, '');
}
