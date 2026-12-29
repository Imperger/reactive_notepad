import type { ReactiveDoc, ReactiveToken } from '../types/reactive'
import { makeTokenPlaceholder } from '../utils/ids'

export function createDefaultDocs(): ReactiveDoc[] {
  const t: Record<string, ReactiveToken> = {
    p_rate: { id: 'p_rate', name: 'hourly_rate', kind: 'var', value: '85', valueType: 'number', formula: '', format: 'usd', suffix: '' },
    p_hours: { id: 'p_hours', name: 'est_hours', kind: 'var', value: '40', valueType: 'number', formula: '', format: 'integer', suffix: ' hrs' },
    p_disc: { id: 'p_disc', name: 'discount_pct', kind: 'var', value: '10', valueType: 'number', formula: '', format: 'integer', suffix: '%' },
    p_tax: { id: 'p_tax', name: 'tax_rate', kind: 'var', value: '20', valueType: 'number', formula: '', format: 'integer', suffix: '%' },
    p_sub: { id: 'p_sub', name: 'subtotal', kind: 'formula', value: '', valueType: 'auto', formula: 'hourly_rate * est_hours', format: 'usd', suffix: '' },
    p_damt: { id: 'p_damt', name: 'discount_amt', kind: 'formula', value: '', valueType: 'auto', formula: 'subtotal * (discount_pct / 100)', format: 'usd', suffix: '' },
    p_taxamt: { id: 'p_taxamt', name: 'tax_amt', kind: 'formula', value: '', valueType: 'auto', formula: '(subtotal - discount_amt) * (tax_rate / 100)', format: 'usd', suffix: '' },
    p_total: { id: 'p_total', name: 'total', kind: 'formula', value: '', valueType: 'auto', formula: 'subtotal - discount_amt + tax_amt', format: 'usd', suffix: '' },
    p_dep: { id: 'p_dep', name: 'deposit', kind: 'formula', value: '', valueType: 'auto', formula: 'total * 0.3', format: 'usd', suffix: '' },

    b_inc: { id: 'b_inc', name: 'income', kind: 'var', value: '4200', valueType: 'number', formula: '', format: 'usd', suffix: '' },
    b_rent: { id: 'b_rent', name: 'rent', kind: 'var', value: '1350', valueType: 'number', formula: '', format: 'usd', suffix: '' },
    b_food: { id: 'b_food', name: 'groceries', kind: 'var', value: '520', valueType: 'number', formula: '', format: 'usd', suffix: '' },
    b_util: { id: 'b_util', name: 'utilities', kind: 'var', value: '190', valueType: 'number', formula: '', format: 'usd', suffix: '' },
    b_save_pct: { id: 'b_save_pct', name: 'savings_target', kind: 'var', value: '20', valueType: 'number', formula: '', format: 'integer', suffix: '%' },
    b_exp: { id: 'b_exp', name: 'expenses', kind: 'formula', value: '', valueType: 'auto', formula: 'rent + groceries + utilities', format: 'usd', suffix: '' },
    b_save: { id: 'b_save', name: 'savings', kind: 'formula', value: '', valueType: 'auto', formula: 'income * (savings_target / 100)', format: 'usd', suffix: '' },
    b_left: { id: 'b_left', name: 'discretionary', kind: 'formula', value: '', valueType: 'auto', formula: 'income - expenses - savings', format: 'usd', suffix: '' },
    b_rate: { id: 'b_rate', name: 'expense_ratio', kind: 'formula', value: '', valueType: 'auto', formula: '(expenses / income) * 100', format: 'fixed2', suffix: '%' },

    g_lvl: { id: 'g_lvl', name: 'level', kind: 'var', value: '8', valueType: 'number', formula: '', format: 'integer', suffix: '' },
    g_base: { id: 'g_base', name: 'base_cost', kind: 'var', value: '100', valueType: 'number', formula: '', format: 'integer', suffix: ' gold' },
    g_scale: { id: 'g_scale', name: 'cost_growth', kind: 'var', value: '1.35', valueType: 'number', formula: '', format: 'fixed2', suffix: '' },
    g_cost: { id: 'g_cost', name: 'upgrade_cost', kind: 'formula', value: '', valueType: 'auto', formula: 'Math.round(base_cost * Math.pow(cost_growth, level - 1))', format: 'integer', suffix: ' gold' },
    g_hp: { id: 'g_hp', name: 'enemy_hp', kind: 'formula', value: '', valueType: 'auto', formula: 'Math.round(50 + level * 35 + Math.pow(level, 1.8) * 6)', format: 'integer', suffix: ' HP' },
    g_dmg: { id: 'g_dmg', name: 'player_dps', kind: 'var', value: '42', valueType: 'number', formula: '', format: 'fixed2', suffix: '' },
    g_ttk: { id: 'g_ttk', name: 'time_to_kill', kind: 'formula', value: '', valueType: 'auto', formula: 'enemy_hp / player_dps', format: 'fixed2', suffix: 's' },
    g_tier: { id: 'g_tier', name: 'difficulty', kind: 'formula', value: '', valueType: 'auto', formula: 'time_to_kill < 6 ? "Easy" : time_to_kill < 12 ? "Balanced" : "Tough"', format: 'plain', suffix: '' }
  }

  return [
    {
      id: 'doc_proposal',
      title: 'Freelance Project Quote',
      html:
        `<div>Hi team,</div>` +
        `<div>Here is the live estimate for the interactive dashboard redesign. At a standard rate of ${makeTokenPlaceholder('p_rate')} per hour for an estimated ${makeTokenPlaceholder('p_hours')}, the base subtotal comes to ${makeTokenPlaceholder('p_sub')}.</div>` +
        `<h2>Pricing Breakdown</h2>` +
        `<div>With a returning-client discount of ${makeTokenPlaceholder('p_disc')} (${makeTokenPlaceholder('p_damt')} off) and ${makeTokenPlaceholder('p_tax')} tax (${makeTokenPlaceholder('p_taxamt')}), the final total is ${makeTokenPlaceholder('p_total')}.</div>` +
        `<div>A 30% deposit of ${makeTokenPlaceholder('p_dep')} reserves the kickoff slot.</div>` +
        `<div><i>Tip: Click any blue number above to edit it and watch every green figure recalculate instantly. Try switching to “Labels” or “Formulas” in the top bar!</i></div>`,
      tokens: {
        p_rate: t.p_rate, p_hours: t.p_hours, p_disc: t.p_disc, p_tax: t.p_tax,
        p_sub: t.p_sub, p_damt: t.p_damt, p_taxamt: t.p_taxamt, p_total: t.p_total, p_dep: t.p_dep
      }
    },
    {
      id: 'doc_budget',
      title: 'Monthly Budget Plan',
      html:
        `<div>My monthly take-home pay is ${makeTokenPlaceholder('b_inc')}. Fixed essentials are ${makeTokenPlaceholder('b_rent')} for rent, ${makeTokenPlaceholder('b_food')} for groceries, and ${makeTokenPlaceholder('b_util')} for utilities — totaling ${makeTokenPlaceholder('b_exp')} (${makeTokenPlaceholder('b_rate')} of income).</div>` +
        `<div>Setting aside ${makeTokenPlaceholder('b_save_pct')} for savings puts ${makeTokenPlaceholder('b_save')} away automatically, leaving ${makeTokenPlaceholder('b_left')} of discretionary spending money each month.</div>`,
      tokens: {
        b_inc: t.b_inc, b_rent: t.b_rent, b_food: t.b_food, b_util: t.b_util,
        b_save_pct: t.b_save_pct, b_exp: t.b_exp, b_save: t.b_save, b_left: t.b_left, b_rate: t.b_rate
      }
    },
    {
      id: 'doc_game',
      title: 'Game Balance Notes',
      html:
        `<div>At stage ${makeTokenPlaceholder('g_lvl')}, the base upgrade starts at ${makeTokenPlaceholder('g_base')} with a growth factor of ${makeTokenPlaceholder('g_scale')}. The current upgrade cost scales to ${makeTokenPlaceholder('g_cost')}.</div>` +
        `<h2>Combat Pacing</h2>` +
        `<div>Enemies spawn with ${makeTokenPlaceholder('g_hp')}. Against a player dealing ${makeTokenPlaceholder('g_dmg')} DPS, the average time-to-kill is ${makeTokenPlaceholder('g_ttk')} — currently tuned as ${makeTokenPlaceholder('g_tier')}.</div>`,
      tokens: {
        g_lvl: t.g_lvl, g_base: t.g_base, g_scale: t.g_scale, g_cost: t.g_cost,
        g_hp: t.g_hp, g_dmg: t.g_dmg, g_ttk: t.g_ttk, g_tier: t.g_tier
      }
    }
  ]
}
