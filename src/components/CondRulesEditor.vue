<script setup lang="ts">
import { computed } from 'vue'
import type { CondOp, CondRule, CondTone, TokenKind } from '../types/reactive'
import { COND_OPS, COND_TONES, COND_TONE_COLOR_MAP } from '../utils/cond'

const props = defineProps<{
  rules: CondRule[]
  kind: TokenKind
}>()

const emit = defineEmits<{
  (e: 'add', defaultTone: CondTone): void
  (e: 'update', idx: number, patch: Partial<CondRule>, commit: boolean): void
  (e: 'remove', idx: number): void
}>()

const hasRegex = computed(() => props.rules.some(r => r.op === 'regex'))

function onAdd() {
  emit('add', props.kind === 'formula' ? 'amber' : 'green')
}
</script>

<template>
  <div class="field-group cond-rules-group">
    <div class="cond-rules-header">
      <label>Conditional color</label>
      <button type="button" class="tiny-btn" @click="onAdd">+ Add rule</button>
    </div>

    <div v-if="rules.length > 0" class="cond-rules-list">
      <div v-for="(rule, idx) in rules" :key="idx" class="cond-rule-row">
        <select
          class="select-input cond-op-select"
          :value="rule.op"
          aria-label="Rule operator"
          @change="emit('update', idx, { op: ($event.target as HTMLSelectElement).value as CondOp }, true)"
        >
          <option v-for="op in COND_OPS" :key="op.value" :value="op.value">{{ op.label }}</option>
        </select>

        <input
          type="text"
          class="text-input mono cond-val-input"
          :value="rule.value"
          placeholder="value"
          aria-label="Rule threshold value"
          @input="emit('update', idx, { value: ($event.target as HTMLInputElement).value }, false)"
        />

        <span
          class="cond-tone-dot"
          :style="{ background: COND_TONE_COLOR_MAP[rule.tone] || COND_TONE_COLOR_MAP.green }"
        />

        <select
          class="select-input cond-tone-select"
          :value="rule.tone"
          aria-label="Pill color"
          @change="emit('update', idx, { tone: ($event.target as HTMLSelectElement).value as CondTone }, true)"
        >
          <option v-for="t in COND_TONES" :key="t.value" :value="t.value">{{ t.label }}</option>
        </select>

        <button
          type="button"
          class="cond-del-btn"
          title="Remove rule"
          aria-label="Remove rule"
          @click="emit('remove', idx)"
        >
          ×
        </button>
      </div>
    </div>

    <div v-if="hasRegex" class="regex-cheat-sheet" aria-label="Regex quick reference">
      <div class="regex-cheat-title">Regex quick reference</div>
      <div class="regex-cheat-grid">
        <span><code>^</code> start</span>
        <span><code>$</code> end</span>
        <span><code>\d</code> digit (0–9)</span>
        <span><code>\w</code> letter / _</span>
        <span><code>\s</code> whitespace</span>
        <span><code>.</code> any char</span>
        <span><code>+</code> 1 or more</span>
        <span><code>*</code> 0 or more</span>
        <span><code>?</code> optional</span>
        <span><code>a|b</code> either / or</span>
        <span><code>[a-z]</code> char set</span>
        <span><code>/pat/i</code> ignore case</span>
      </div>
    </div>

    <span class="field-help">First matching rule tints the pill (errors always show red).</span>
  </div>
</template>
