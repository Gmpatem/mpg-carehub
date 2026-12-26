import { createCn } from 'cn/config'

/**
 * Joins class names; the last one wins where two set the same thing.
 * The names here are CareHub's own, from src/styles/theme.css. Without them a
 * size such as text-item is taken for a colour and drops out as soon as a
 * colour follows. src/lib/cn.test.ts checks that no name is missing.
 */
export const cn = createCn({
  extend: {
    theme: {
      text: ['label', 'table', 'item', 'input', 'dialog', 'cash', 'amount'],
      radius: ['label', 'card'],
      shadow: ['row-bar'],
      spacing: [
        'control-sm',
        'control',
        'control-lg',
        'row',
        'row-patient',
        'heading',
        'menu-item',
        'menu-frontline',
        'header',
        'scan-h',
        'head-compact',
        'area-compact',
        'bell-btn',
        'active-bar',
        'workspace-gap',
        'menu',
        'menu-rail',
        'queue',
        'ws-queue',
        'ws-bill',
        'ws-pay',
        'ws-queue-min',
        'ws-pay-min',
        'ws-patients-narrow',
        'bell-w',
        'bell-h',
        'notes',
        'toast',
        'panel',
        'dialog',
        'ws-search',
        'popup-md',
        'popup-patient',
        'popup-edit',
        'popup-select',
        'popup-slip',
        'popup-admit-side',
        'popup-discharge-side',
        'popup-bill-side',
        'popup-lg-w',
        'popup-lg-h',
        'popup-discharge-w',
        'popup-discharge-h',
        'popup-admit-w',
        'popup-admit-h',
        'login',
        'content',
        'scan-w',
      ],
    },
  },
})
