import { describe, expect, it } from "vitest";
import { findDuplicatePlaidItem } from "@/lib/plaidDuplicates";

describe("findDuplicatePlaidItem", () => {
  const existingItems = [
    {
      id: "item_fid_old",
      itemId: "plaid_fid_old",
      institutionId: "ins_12",
      institutionName: "Fidelity",
      isDemo: false,
    },
    {
      id: "item_demo",
      itemId: "plaid_demo",
      institutionId: "ins_12",
      institutionName: "Fidelity",
      isDemo: true,
    },
    {
      id: "item_manual",
      itemId: "manual_item",
      institutionId: null,
      institutionName: "Manual",
      isDemo: false,
    },
  ];

  const existingAccounts = [
    { itemId: "item_fid_old", mask: "7571", type: "investment", subtype: "roth" },
    { itemId: "item_fid_old", mask: "7944", type: "investment", subtype: "brokerage" },
    { itemId: "item_demo", mask: "7571", type: "investment", subtype: "roth" },
  ];

  it("blocks linking the same institution with the exact same masked accounts", () => {
    const match = findDuplicatePlaidItem({
      existingItems,
      existingAccounts,
      incomingPlaidItemId: "plaid_fid_new",
      incomingInstitutionId: "ins_12",
      incomingInstitutionName: "Fidelity",
      incomingAccounts: [
        { mask: "7571", type: "investment", subtype: "roth" },
        { mask: "7944", type: "investment", subtype: "brokerage" },
      ],
    });
    expect(match).toEqual({
      existingItemId: "item_fid_old",
      institutionName: "Fidelity",
      matchedMasks: ["7571", "7944"],
    });
  });

  it("falls back to normalized institution name when institutionId is absent", () => {
    const match = findDuplicatePlaidItem({
      existingItems,
      existingAccounts,
      incomingPlaidItemId: "plaid_fid_new",
      incomingInstitutionId: null,
      incomingInstitutionName: "  fidelity ",
      incomingAccounts: [{ mask: "7571", type: "investment", subtype: "roth" }],
    });
    expect(match?.existingItemId).toBe("item_fid_old");
    expect(match?.matchedMasks).toEqual(["7571"]);
  });

  it("allows linking when incoming accounts include a brand-new mask not yet tracked", () => {
    const match = findDuplicatePlaidItem({
      existingItems,
      existingAccounts,
      incomingPlaidItemId: "plaid_fid_new",
      incomingInstitutionId: "ins_12",
      incomingInstitutionName: "Fidelity",
      incomingAccounts: [
        { mask: "7571", type: "investment", subtype: "roth" },
        { mask: "1122", type: "investment", subtype: "401k" },
      ],
    });
    expect(match).toBeNull();
  });

  it("allows linking a separate login at the same bank with distinct account masks", () => {
    const match = findDuplicatePlaidItem({
      existingItems,
      existingAccounts,
      incomingPlaidItemId: "plaid_fid_other",
      incomingInstitutionId: "ins_12",
      incomingInstitutionName: "Fidelity",
      incomingAccounts: [{ mask: "4455", type: "investment", subtype: "brokerage" }],
    });
    expect(match).toBeNull();
  });

  it("allows linking when incoming accounts have no masks or match only demo items", () => {
    expect(
      findDuplicatePlaidItem({
        existingItems,
        existingAccounts,
        incomingPlaidItemId: "plaid_fid_nomask",
        incomingInstitutionId: "ins_12",
        incomingInstitutionName: "Fidelity",
        incomingAccounts: [{ mask: null, type: "investment", subtype: "roth" }],
      })
    ).toBeNull();

    expect(
      findDuplicatePlaidItem({
        existingItems: [existingItems[1]],
        existingAccounts: [existingAccounts[2]],
        incomingPlaidItemId: "plaid_fid_real",
        incomingInstitutionId: "ins_12",
        incomingInstitutionName: "Fidelity",
        incomingAccounts: [{ mask: "7571", type: "investment", subtype: "roth" }],
      })
    ).toBeNull();
  });
});
