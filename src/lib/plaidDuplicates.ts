export interface ExistingPlaidItemSummary {
  id: string;
  itemId: string;
  institutionId: string | null;
  institutionName: string;
  isDemo?: boolean;
}

export interface PlaidAccountSignatureInput {
  itemId?: string;
  mask?: string | null;
  type?: string | null;
  subtype?: string | null;
}

export interface DuplicatePlaidMatch {
  existingItemId: string;
  institutionName: string;
  matchedMasks: string[];
}

function normalizeInstName(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function accountSigKey(acc: PlaidAccountSignatureInput): string | null {
  const mask = (acc.mask ?? "").trim().toLowerCase();
  if (!mask) return null;
  const type = (acc.type ?? "").trim().toLowerCase();
  return `${type}:${mask}`;
}

function institutionsMatch(
  existing: ExistingPlaidItemSummary,
  incomingInstitutionId: string | null | undefined,
  incomingInstitutionName: string | null | undefined
): boolean {
  const exId = (existing.institutionId ?? "").trim();
  const inId = (incomingInstitutionId ?? "").trim();
  if (exId && inId) {
    return exId === inId;
  }
  const exName = normalizeInstName(existing.institutionName);
  const inName = normalizeInstName(incomingInstitutionName);
  return Boolean(exName && inName && exName === inName);
}

/**
 * Checks whether an incoming Plaid link duplicates an already-connected bank item
 * (same institution and 100% of incoming masked accounts already exist on that item).
 * Separate logins with distinct account masks, or links that add a new account, are allowed.
 */
export function findDuplicatePlaidItem(input: {
  existingItems: ExistingPlaidItemSummary[];
  existingAccounts: PlaidAccountSignatureInput[];
  incomingPlaidItemId: string;
  incomingInstitutionId?: string | null;
  incomingInstitutionName?: string | null;
  incomingAccounts: PlaidAccountSignatureInput[];
}): DuplicatePlaidMatch | null {
  const incomingKeys = new Map<string, string>();
  for (const acc of input.incomingAccounts) {
    const key = accountSigKey(acc);
    if (!key) continue;
    incomingKeys.set(key, (acc.mask ?? "").trim());
  }
  if (incomingKeys.size === 0) return null;

  const accountsByItem = new Map<string, Set<string>>();
  for (const acc of input.existingAccounts) {
    if (!acc.itemId) continue;
    const key = accountSigKey(acc);
    if (!key) continue;
    const set = accountsByItem.get(acc.itemId) ?? new Set<string>();
    set.add(key);
    accountsByItem.set(acc.itemId, set);
  }

  for (const item of input.existingItems) {
    if (item.isDemo) continue;
    if (item.itemId === "manual_item" || item.itemId === "csv_imports_item") continue;
    if (item.itemId === input.incomingPlaidItemId) continue;
    if (!institutionsMatch(item, input.incomingInstitutionId, input.incomingInstitutionName)) {
      continue;
    }

    const existingSet = accountsByItem.get(item.id);
    if (!existingSet || existingSet.size === 0) continue;

    const matchedMasks: string[] = [];
    for (const [key, mask] of incomingKeys) {
      if (existingSet.has(key)) matchedMasks.push(mask);
    }

    if (matchedMasks.length === incomingKeys.size) {
      return {
        existingItemId: item.id,
        institutionName: item.institutionName,
        matchedMasks: Array.from(new Set(matchedMasks)),
      };
    }
  }

  return null;
}
