import { describe, expect, it } from "vitest";
import { formatInvestmentTxLabel } from "@/components/InvestmentRothSection";

describe("formatInvestmentTxLabel", () => {
  it("strips noisy brokerage boilerplate, repeated fund names, and duplicate tickers", () => {
    expect(
      formatInvestmentTxLabel({
        name: "SPAXX FIDELITY GOVERNMENT MONEY MARKET - DIVIDEND RECEIVED FIDELITY GOVERNMENT MONEY MARKET (SPAXX) (Cash)",
        ticker: "SPAXX",
        subtype: "dividend",
      })
    ).toBe("Dividend · Fidelity Government Money Market");

    expect(
      formatInvestmentTxLabel({
        name: "SPAXX FIDELITY GOVERNMENT MONEY MARKET - REINVESTMENT FIDELITY GOVERNMENT MONEY MARKET (SPAXX) (Cash)",
        ticker: "SPAXX",
        subtype: "buy",
      })
    ).toBe("Reinvest · Fidelity Government Money Market");

    expect(
      formatInvestmentTxLabel({
        name: "FXAIX FIDELITY 500 INDEX FUND - YOU BOUGHT PROSPECTUS UNDER SEPARATE COVER FIDELITY 500 INDEX FUND (FXAIX) (Cash)",
        ticker: "FXAIX",
        subtype: "buy",
      })
    ).toBe("Bought · Fidelity 500 Index Fund");
  });

  it("preserves clean labels and acronyms", () => {
    expect(
      formatInvestmentTxLabel({
        name: "CASH CONTRIBUTION CURRENT YEAR (Cash)",
        ticker: null,
        subtype: "contribution",
      })
    ).toBe("Cash Contribution Current Year");

    expect(
      formatInvestmentTxLabel({
        name: "Roth IRA ACH Deposit",
        ticker: null,
        subtype: "contribution",
      })
    ).toBe("Roth IRA ACH Deposit");
  });
});
