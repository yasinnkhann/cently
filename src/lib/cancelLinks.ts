export interface CancellationLinkInfo {
  url: string;
  isDirect: boolean;
}

const DIRECT_CANCEL_DIRECTORY: Array<{ pattern: RegExp; url: string }> = [
  { pattern: /\bnetflix\b/i, url: "https://www.netflix.com/cancelplan" },
  { pattern: /\bspotify\b/i, url: "https://www.spotify.com/account/subscription/" },
  { pattern: /\bhulu\b/i, url: "https://secure.hulu.com/account" },
  { pattern: /\bdisney\s*\+?/i, url: "https://www.disneyplus.com/account" },
  { pattern: /\bmax\b|\bhbo\b/i, url: "https://auth.max.com/subscription" },
  { pattern: /\bpeacock\b/i, url: "https://www.peacocktv.com/account/plans" },
  { pattern: /\bparamount\b/i, url: "https://www.paramountplus.com/account/" },
  { pattern: /\bapple\b|\bicloud\b/i, url: "https://support.apple.com/en-us/118428" },
  { pattern: /\byoutube\b/i, url: "https://www.youtube.com/paid_memberships" },
  { pattern: /\bamazon\s*prime\b/i, url: "https://www.amazon.com/mc/pipelines/cancellation" },
  { pattern: /\baudible\b/i, url: "https://www.audible.com/account/overview" },
  { pattern: /\bkindle\b/i, url: "https://www.amazon.com/kindle-dbs/ku/ku-central" },
  { pattern: /\bopenai\b|\bchatgpt\b/i, url: "https://chatgpt.com/#settings/Subscription" },
  { pattern: /\banthropic\b|\bclaude\b/i, url: "https://claude.ai/settings/billing" },
  { pattern: /\bcursor\b/i, url: "https://www.cursor.com/settings" },
  { pattern: /\bgithub\b/i, url: "https://github.com/settings/billing/plans" },
  { pattern: /\bvercel\b/i, url: "https://vercel.com/account/billing" },
  { pattern: /\badobe\b/i, url: "https://account.adobe.com/plans" },
  { pattern: /\bnyt\b|\bnew york times\b/i, url: "https://myaccount.nytimes.com/seg/subscription" },
  { pattern: /\bwsj\b|\bwall street journal\b/i, url: "https://customercenter.wsj.com/manage" },
  { pattern: /\bsubstack\b/i, url: "https://substack.com/settings" },
  { pattern: /\bpatreon\b/i, url: "https://www.patreon.com/settings/memberships" },
  { pattern: /\bmedium\b/i, url: "https://medium.com/me/settings/membership" },
  { pattern: /\bpeloton\b/i, url: "https://members.onepeloton.com/preferences/subscriptions" },
  { pattern: /\bequinox\b/i, url: "https://www.equinox.com/account" },
  { pattern: /\bclasspass\b/i, url: "https://classpass.com/account/settings" },
  { pattern: /\bplanet fitness\b/i, url: "https://www.planetfitness.com/my-account" },
  { pattern: /\bdropbox\b/i, url: "https://www.dropbox.com/account/plan" },
  { pattern: /\bgoogle\s*(one|storage|workspace)\b/i, url: "https://one.google.com/settings" },
  { pattern: /\bnotion\b/i, url: "https://www.notion.so/my-account" },
  { pattern: /\bfigma\b/i, url: "https://www.figma.com/settings" },
  { pattern: /\b1password\b/i, url: "https://my.1password.com/billing" },
  { pattern: /\bbitwarden\b/i, url: "https://vault.bitwarden.com/#/settings/subscription" },
  { pattern: /\blinkedin\b/i, url: "https://www.linkedin.com/mypreferences/d/manage-subscription" },
  { pattern: /\bduolingo\b/i, url: "https://www.duolingo.com/settings/super" },
  { pattern: /\bheadspace\b/i, url: "https://www.headspace.com/subscription/manage" },
  { pattern: /\bcalm\b/i, url: "https://www.calm.com/profile/manage-subscription" },
  { pattern: /\bdoordash\b|\bdashpass\b/i, url: "https://www.doordash.com/consumer/dashpass/manage/" },
  { pattern: /\buber\b/i, url: "https://m.uber.com/go/uber-one" },
  { pattern: /\binstacart\b/i, url: "https://www.instacart.com/store/account/instacart_plus" },
  { pattern: /\bhellofresh\b/i, url: "https://www.hellofresh.com/my-account/plan-settings" },
  { pattern: /\bchewy\b/i, url: "https://www.chewy.com/app/autoship" },
  { pattern: /\bverizon\b/i, url: "https://www.verizon.com/digital/nsa/secure/ui/acct/overview" },
  { pattern: /\bt-mobile\b/i, url: "https://www.t-mobile.com/account/dashboard" },
  { pattern: /\bat&t\b/i, url: "https://www.att.com/acctmgmt/overview" },
  { pattern: /\bxfinity\b|\bcomcast\b/i, url: "https://www.xfinity.com/support/cancel-service" },
  { pattern: /\bspectrum\b/i, url: "https://www.spectrum.net/account-summary" },
  { pattern: /\bstarlink\b/i, url: "https://www.starlink.com/account/home" },
];

export function getCancellationLink(
  merchantName: string,
  merchantKey?: string,
  customUrl?: string | null
): CancellationLinkInfo {
  const trimmedCustom = customUrl?.trim();
  if (trimmedCustom && /^https?:\/\//i.test(trimmedCustom)) {
    return { url: trimmedCustom, isDirect: true };
  }

  const hay = `${merchantName} ${merchantKey ?? ""}`;
  for (const entry of DIRECT_CANCEL_DIRECTORY) {
    if (entry.pattern.test(hay)) {
      return { url: entry.url, isDirect: true };
    }
  }

  const query = encodeURIComponent(`how to cancel ${merchantName} subscription`);
  return {
    url: `https://www.google.com/search?q=${query}`,
    isDirect: false,
  };
}
