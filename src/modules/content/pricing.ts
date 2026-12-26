/** 完整示例的静态套餐页，独立于新闻存储。 */
import { pricingPageContent } from "./pricing.data.js";
import type { LocalizedPricingPage, SupportedLocale } from "./content.contract.js";

export function pricing(locale: SupportedLocale): LocalizedPricingPage {
  const source = pricingPageContent;
  return {
    eyebrow: source.eyebrow[locale],
    title: source.title[locale],
    lead: source.lead[locale],
    note: source.note[locale],
    plans: source.plans.map((plan) => ({
      key: plan.key,
      featured: plan.featured,
      ctaPath: plan.ctaPath,
      name: plan.name[locale],
      badge: plan.badge[locale],
      price: plan.price[locale],
      period: plan.period[locale],
      description: plan.description[locale],
      cta: plan.cta[locale],
      features: plan.features[locale],
    })),
    includes: {
      eyebrow: source.includes.eyebrow[locale],
      title: source.includes.title[locale],
      items: source.includes.items[locale],
    },
  };
}
