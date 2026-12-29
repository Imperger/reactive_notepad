<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type {
  CondRule,
  CondTone,
  EvalResult,
  ReactiveDoc,
  ReactiveToken,
  SidebarTab,
  TokenKind,
  ValueFormat,
  ValueType
} from '../types/reactive'
import { IDENT_RE, JS_RESERVED } from '../utils/ids'
import { FORMULA_POLL_MIN_SEC, getDefaultSliderBounds, normalizePollIntervalSec } from '../utils/values'
import CondRulesEditor from './CondRulesEditor.vue'

const props = defineProps<{
  doc: ReactiveDoc | undefined
  selectedTokenId: string | null
  evalResults: Map<string, EvalResult>
  tab: SidebarTab
  open: boolean
}>()

const emit = defineEmits<{
  (e: 'update:tab', tab: SidebarTab): void
  (e: 'close'): void
  (e: 'select-token', id: string, scroll: boolean): void
  (e: 'rename', oldName: string, newName: string): void
  (e: 'change-kind', kind: TokenKind): void
  (e: 'update-value', val: string, commit: boolean): void
  (e: 'update-value-type', vt: ValueType): void
  (e: 'update-slider', patch: Partial<ReactiveToken>, recompute: boolean, commit: boolean): void
  (e: 'update-checkbox', enabled: boolean): void
  (e: 'update-formula', formula: string, commit: boolean): void
  (e: 'update-refresh-button', enabled: boolean): void
  (e: 'update-poll', enabled: boolean, intervalSec: number, commit: boolean): void
  (e: 'update-poll-progress', enabled: boolean): void
  (e: 'update-format', format: ValueFormat): void
  (e: 'update-suffix', suffix: string, commit: boolean): void
  (e: 'add-cond-rule', defaultTone: CondTone): void
  (e: 'update-cond-rule', idx: number, patch: Partial<CondRule>, commit: boolean): void
  (e: 'remove-cond-rule', idx: number): void
  (e: 'unlink'): void
  (e: 'delete'): void
  (e: 'resize-start', ev: PointerEvent): void
  (e: 'resize-reset'): void
}>()

const searchQuery = ref('')
const nameDraft = ref('')
const nameError = ref('')
const formulaTextarea = ref<HTMLTextAreaElement | null>(null)
const showFormulaHelp = ref(false)

const allTokens = computed(() => props.doc ? Object.values(props.doc.tokens) : [])
const selectedToken = computed(() => (props.doc && props.selectedTokenId) ? props.doc.tokens[props.selectedTokenId] : null)
const selectedRes = computed(() => props.selectedTokenId ? props.evalResults.get(props.selectedTokenId) ?? null : null)
const otherTokens = computed(() => allTokens.value.filter(t => t.id !== selectedToken.value?.id))

const filteredTokens = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return allTokens.value
  return allTokens.value.filter(t =>
    t.name.toLowerCase().includes(q) ||
    (t.formula && t.formula.toLowerCase().includes(q)) ||
    (t.value && t.value.toLowerCase().includes(q))
  )
})

const isNumericVar = computed(() =>
  !!(selectedToken.value && selectedToken.value.kind === 'var' && selectedRes.value && typeof selectedRes.value.value === 'number' && Number.isFinite(selectedRes.value.value))
)

const isBooleanVar = computed(() =>
  !!(selectedToken.value && selectedToken.value.kind === 'var' && selectedRes.value && typeof selectedRes.value.value === 'boolean')
)

const sliderBounds = computed(() => {
  const tok = selectedToken.value
  const curVal = (selectedRes.value && typeof selectedRes.value.value === 'number' && Number.isFinite(selectedRes.value.value))
    ? selectedRes.value.value
    : 0
  const defaults = getDefaultSliderBounds(curVal)
  const min = Number.isFinite(Number(tok?.sliderMin)) ? Number(tok!.sliderMin) : defaults.min
  let max = Number.isFinite(Number(tok?.sliderMax)) ? Number(tok!.sliderMax) : defaults.max
  const step = (Number.isFinite(Number(tok?.sliderStep)) && Number(tok!.sliderStep) > 0) ? Number(tok!.sliderStep) : defaults.step
  if (max <= min) max = min + Math.max(1, step * 10)
  return { min, max, step, clamped: Math.min(max, Math.max(min, curVal)) }
})

const upstreamIds = computed(() => selectedRes.value ? Array.from(selectedRes.value.deps) : [])
const downstreamIds = computed(() => selectedRes.value ? Array.from(selectedRes.value.dependents) : [])

watch(selectedToken, (tok) => {
  nameDraft.value = tok?.name ?? ''
  nameError.value = ''
}, { immediate: true })

function onNameInput() {
  const tok = selectedToken.value
  if (!tok || !props.doc) return
  const candidate = nameDraft.value.trim()
  if (!IDENT_RE.test(candidate)) {
    nameError.value = 'Use letters, numbers, _ or $ (cannot start with a number).'
    return
  }
  if (JS_RESERVED.has(candidate)) {
    nameError.value = `"${candidate}" is a reserved JavaScript keyword.`
    return
  }
  const dup = allTokens.value.find(t => t.id !== tok.id && t.name === candidate)
  if (dup) {
    nameError.value = `"${candidate}" is already used by another token.`
    return
  }
  nameError.value = ''
  emit('rename', tok.name, candidate)
}

function insertRefIntoFormula(refName: string) {
  const tok = selectedToken.value
  if (!tok) return
  const textarea = formulaTextarea.value
  if (textarea) {
    const start = textarea.selectionStart ?? tok.formula.length
    const end = textarea.selectionEnd ?? start
    const next = tok.formula.slice(0, start) + refName + tok.formula.slice(end)
    emit('update-formula', next, true)
    requestAnimationFrame(() => {
      textarea.focus()
      textarea.setSelectionRange(start + refName.length, start + refName.length)
    })
  } else {
    emit('update-formula', `${tok.formula}${refName}`, true)
  }
}

function onToggleSlider(e: Event) {
  const enabled = (e.target as HTMLInputElement).checked
  const tok = selectedToken.value
  if (!tok) return
  if (enabled) {
    emit('update-slider', {
      sliderEnabled: true,
      sliderMin: sliderBounds.value.min,
      sliderMax: sliderBounds.value.max,
      sliderStep: sliderBounds.value.step
    }, false, true)
  } else {
    emit('update-slider', { sliderEnabled: false }, false, true)
  }
}

function onSliderBound(prop: 'sliderMin' | 'sliderMax' | 'sliderStep', raw: string, commit: boolean) {
  const n = Number(raw)
  if (!Number.isFinite(n)) return
  if (prop === 'sliderStep' && n <= 0) return
  emit('update-slider', { [prop]: n }, false, commit)
}

function onPollToggle(e: Event) {
  const enabled = (e.target as HTMLInputElement).checked
  const sec = normalizePollIntervalSec(selectedToken.value?.pollIntervalSec)
  emit('update-poll', enabled, sec, true)
}

function onPollIntervalInput(raw: string, commit: boolean) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < FORMULA_POLL_MIN_SEC) {
    if (commit) emit('update-poll', !!selectedToken.value?.pollEnabled, normalizePollIntervalSec(raw), true)
    return
  }
  emit('update-poll', !!selectedToken.value?.pollEnabled, Math.round(n * 100) / 100, commit)
}
</script>

<template>
  <aside class="sidebar" :class="{ collapsed: !open }">
    <div
      class="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Inspector panel"
      title="Drag to resize (double-click to reset)"
      @pointerdown="emit('resize-start', $event)"
      @dblclick="emit('resize-reset')"
    />

    <div class="sidebar-tabs">
      <button class="tab-btn" :class="{ active: tab === 'inspector' }" @click="emit('update:tab', 'inspector')">
        Inspector
      </button>
      <button class="tab-btn" :class="{ active: tab === 'variables' }" @click="emit('update:tab', 'variables')">
        All Variables <span class="count-badge">{{ allTokens.length }}</span>
      </button>
      <button
        type="button"
        class="icon-btn sidebar-close-btn"
        title="Close Inspector"
        aria-label="Close Inspector"
        @click="emit('close')"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
    </div>

    <!-- Inspector Tab -->
    <div class="tab-content" :class="{ active: tab === 'inspector' }">
      <div v-if="!selectedToken || !selectedRes" class="inspector-empty">
        <div class="empty-icon">fx</div>
        <h3>No token selected</h3>
        <p>Click any highlighted value in the document to inspect or edit it, or select plain text and right-click to make it reactive.</p>
        <div class="quick-tips">
          <div class="tip-row"><span class="pill-demo var-demo">120</span> Variable — editable input value</div>
          <div class="tip-row"><span class="pill-demo formula-demo">2,400</span> Formula — live JS expression</div>
        </div>
      </div>

      <div v-else class="inspector-form">
        <div class="inspector-header">
          <span class="kind-badge" :class="selectedToken.kind">
            {{ selectedToken.kind === 'formula' ? 'Formula (JS)' : 'Variable' }}
          </span>
          <div class="header-actions">
            <button class="tiny-btn" title="Convert back to plain text" @click="emit('unlink')">Unlink</button>
            <button class="tiny-btn danger" title="Remove token and text" @click="emit('delete')">Delete</button>
          </div>
        </div>

        <div class="field-group">
          <label for="tokenNameInput">Variable name</label>
          <input
            id="tokenNameInput"
            v-model="nameDraft"
            type="text"
            class="text-input mono"
            placeholder="e.g. unit_price"
            spellcheck="false"
            autocomplete="off"
            @input="onNameInput"
          />
          <span v-if="nameError" class="field-error">{{ nameError }}</span>
          <span class="field-help">Used to reference this value inside JS formulas.</span>
        </div>

        <div class="field-group">
          <label>Mode</label>
          <div class="segmented full-width">
            <button type="button" class="seg-btn" :class="{ active: selectedToken.kind === 'var' }" @click="emit('change-kind', 'var')">
              Variable (Input)
            </button>
            <button type="button" class="seg-btn" :class="{ active: selectedToken.kind === 'formula' }" @click="emit('change-kind', 'formula')">
              Formula (JS)
            </button>
          </div>
        </div>

        <!-- Variable Mode -->
        <template v-if="selectedToken.kind === 'var'">
          <div class="field-group">
            <label for="tokenValueInput">Value</label>
            <input
              id="tokenValueInput"
              type="text"
              class="text-input mono"
              :value="selectedToken.value"
              placeholder="Enter a number, text, or boolean"
              spellcheck="false"
              @input="emit('update-value', ($event.target as HTMLInputElement).value, false)"
            />
          </div>

          <div class="field-group">
            <label for="tokenValueType">Value type</label>
            <select
              id="tokenValueType"
              class="select-input full-width"
              :value="selectedToken.valueType || 'auto'"
              @change="emit('update-value-type', ($event.target as HTMLSelectElement).value as ValueType)"
            >
              <option value="auto">Auto-detect</option>
              <option value="number">Number</option>
              <option value="string">Text (string)</option>
              <option value="boolean">Boolean (true/false)</option>
              <option value="json">JSON (array/object)</option>
            </select>
          </div>

          <div class="field-group slider-group">
            <label class="checkbox-label">
              <input
                type="checkbox"
                :checked="!!selectedToken.sliderEnabled"
                :disabled="!isNumericVar && !selectedToken.sliderEnabled"
                @change="onToggleSlider"
              />
              <span>Draggable slider</span>
            </label>
            <span v-if="!isNumericVar && !selectedToken.sliderEnabled" class="field-help">
              Set a numeric value to use a slider.
            </span>
            <div v-if="selectedToken.sliderEnabled" class="slider-controls">
              <input
                type="range"
                class="var-slider"
                :min="sliderBounds.min"
                :max="sliderBounds.max"
                :step="sliderBounds.step"
                :value="sliderBounds.clamped"
                aria-label="Variable slider"
                @input="emit('update-value', ($event.target as HTMLInputElement).value, false)"
                @change="emit('update-value', ($event.target as HTMLInputElement).value, true)"
              />
              <div class="slider-config-row">
                <label class="slider-config-field">
                  <span>Min</span>
                  <input
                    type="number"
                    class="text-input mono slider-config-input"
                    step="any"
                    :value="sliderBounds.min"
                    @input="onSliderBound('sliderMin', ($event.target as HTMLInputElement).value, false)"
                    @change="onSliderBound('sliderMin', ($event.target as HTMLInputElement).value, true)"
                  />
                </label>
                <label class="slider-config-field">
                  <span>Max</span>
                  <input
                    type="number"
                    class="text-input mono slider-config-input"
                    step="any"
                    :value="sliderBounds.max"
                    @input="onSliderBound('sliderMax', ($event.target as HTMLInputElement).value, false)"
                    @change="onSliderBound('sliderMax', ($event.target as HTMLInputElement).value, true)"
                  />
                </label>
                <label class="slider-config-field">
                  <span>Step</span>
                  <input
                    type="number"
                    class="text-input mono slider-config-input"
                    min="0.0001"
                    step="any"
                    :value="sliderBounds.step"
                    @input="onSliderBound('sliderStep', ($event.target as HTMLInputElement).value, false)"
                    @change="onSliderBound('sliderStep', ($event.target as HTMLInputElement).value, true)"
                  />
                </label>
              </div>
            </div>
          </div>

          <div v-if="isBooleanVar || selectedToken.checkboxEnabled" class="field-group checkbox-toggle-group">
            <label class="checkbox-label">
              <input
                type="checkbox"
                :checked="!!selectedToken.checkboxEnabled"
                @change="emit('update-checkbox', ($event.target as HTMLInputElement).checked)"
              />
              <span>Show as checkbox</span>
            </label>
          </div>
        </template>

        <!-- Formula Mode -->
        <template v-else>
          <div class="field-group">
            <div class="formula-label-row">
              <label for="tokenFormulaInput">JavaScript expression or snippet</label>
              <button
                type="button"
                class="formula-help-btn"
                :class="{ active: showFormulaHelp }"
                :aria-expanded="showFormulaHelp"
                title="Helper functions cheat sheet"
                aria-label="Helper functions cheat sheet"
                @click="showFormulaHelp = !showFormulaHelp"
              >
                ?
              </button>
            </div>
            <textarea
              id="tokenFormulaInput"
              ref="formulaTextarea"
              class="code-textarea mono"
              rows="4"
              spellcheck="false"
              :value="selectedToken.formula"
              placeholder="e.g. price * qty * (1 - discount / 100)"
              @input="emit('update-formula', ($event.target as HTMLTextAreaElement).value, false)"
            />
            <div v-if="showFormulaHelp" class="formula-cheat-sheet" role="region" aria-label="Formula helper functions">
              <div class="regex-cheat-title">Helper functions</div>
              <div class="formula-cheat-list">
                <div class="formula-cheat-item">
                  <code>fetch_json(url, init?)</code>
                  <span>Fetch &amp; parse JSON (use with <code>await</code> or directly)</span>
                </div>
                <div class="formula-cheat-item">
                  <code>fetch_text(url, init?)</code>
                  <span>Fetch response body as plain text</span>
                </div>
                <div class="formula-cheat-item">
                  <code>rnd(len = 8, set = 'alnum', literal = false)</code>
                  <span>Crypto-random string. Presets: <code>num</code>, <code>lower</code>, <code>upper</code>, <code>alpha</code>, <code>alnum</code>, <code>hex</code>, <code>HEX</code>, <code>sym</code>, <code>all</code> (combine with <code>+</code>). Pass <code>true</code> for literal chars.</span>
                </div>
              </div>
              <div class="formula-cheat-note">Standard JS (<code>await</code>, <code>Date.now()</code>, <code>Math.*</code>) works directly. Use <code>return</code> for multi-line snippets.</div>
            </div>
            <span v-else class="field-help">Write an expression, or multiple statements using <code>return</code>.</span>
          </div>

          <div class="field-group">
            <label>Insert variable reference</label>
            <div class="ref-chips">
              <span v-if="otherTokens.length === 0" class="muted">No other variables yet.</span>
              <button
                v-for="other in otherTokens"
                :key="other.id"
                type="button"
                class="ref-chip"
                :class="{ 'is-formula': other.kind === 'formula' }"
                :title="`Insert ${other.name} into formula`"
                @click="insertRefIntoFormula(other.name)"
              >
                {{ other.name }}
              </button>
            </div>
          </div>

          <div class="field-group poll-group">
            <div class="poll-row">
              <label class="checkbox-label">
                <input
                  type="checkbox"
                  :checked="!!selectedToken.pollEnabled"
                  @change="onPollToggle"
                />
                <span>Auto-refresh interval</span>
              </label>
              <div class="poll-interval-wrap" :class="{ 'is-disabled': !selectedToken.pollEnabled }">
                <input
                  type="number"
                  class="text-input mono poll-interval-input"
                  min="0.25"
                  step="0.25"
                  :disabled="!selectedToken.pollEnabled"
                  :value="normalizePollIntervalSec(selectedToken.pollIntervalSec)"
                  aria-label="Auto-refresh interval in seconds"
                  @input="onPollIntervalInput(($event.target as HTMLInputElement).value, false)"
                  @change="onPollIntervalInput(($event.target as HTMLInputElement).value, true)"
                />
                <span class="poll-unit">s</span>
              </div>
            </div>
            <label v-if="selectedToken.pollEnabled" class="checkbox-label poll-progress-toggle">
              <input
                type="checkbox"
                :checked="!!selectedToken.pollProgressEnabled"
                @change="emit('update-poll-progress', ($event.target as HTMLInputElement).checked)"
              />
              <span>Show refresh progress bar</span>
            </label>
          </div>

          <div class="field-group">
            <label class="checkbox-label">
              <input
                type="checkbox"
                :checked="!!selectedToken.refreshButtonEnabled"
                @change="emit('update-refresh-button', ($event.target as HTMLInputElement).checked)"
              />
              <span>Show refresh button</span>
            </label>
          </div>
        </template>

        <!-- Format & Suffix -->
        <div class="field-row">
          <div class="field-group flex-1">
            <label for="tokenFormatSelect">Format</label>
            <select
              id="tokenFormatSelect"
              class="select-input full-width"
              :value="selectedToken.format || 'auto'"
              @change="emit('update-format', ($event.target as HTMLSelectElement).value as ValueFormat)"
            >
              <option value="auto">Auto</option>
              <option value="plain">Plain</option>
              <option value="integer">Integer</option>
              <option value="fixed2">Fixed (2 dec)</option>
              <option value="percent">Percent (%)</option>
              <option value="usd">Currency ($)</option>
              <option value="eur">Currency (€)</option>
              <option value="uah">Currency (₴)</option>
            </select>
          </div>
          <div class="field-group flex-small">
            <label for="tokenSuffixInput">Suffix</label>
            <input
              id="tokenSuffixInput"
              type="text"
              class="text-input"
              placeholder="hrs"
              spellcheck="false"
              :value="selectedToken.suffix || ''"
              @input="emit('update-suffix', ($event.target as HTMLInputElement).value, false)"
            />
          </div>
        </div>

        <!-- Conditional Color Rules -->
        <CondRulesEditor
          :rules="selectedToken.condRules || []"
          :kind="selectedToken.kind"
          @add="emit('add-cond-rule', $event)"
          @update="(i, patch, commit) => emit('update-cond-rule', i, patch, commit)"
          @remove="emit('remove-cond-rule', $event)"
        />

        <!-- Output Preview -->
        <div class="output-box" :class="{ 'is-error': !!selectedRes.error }">
          <span class="output-label">Output</span>
          <div class="output-value mono">
            {{ selectedRes.error ? selectedRes.error : (selectedRes.formatted || '""') }}
          </div>
        </div>

        <!-- Dependencies -->
        <div class="deps-section">
          <div class="deps-group">
            <span class="deps-label">Depends on</span>
            <div class="deps-list">
              <span v-if="upstreamIds.length === 0" class="muted">None</span>
              <button
                v-for="depId in upstreamIds"
                :key="depId"
                type="button"
                class="dep-link up"
                @click="emit('select-token', depId, true)"
              >
                {{ doc?.tokens[depId]?.name || depId }}
              </button>
            </div>
          </div>
          <div class="deps-group">
            <span class="deps-label">Used by</span>
            <div class="deps-list">
              <span v-if="downstreamIds.length === 0" class="muted">None</span>
              <button
                v-for="depId in downstreamIds"
                :key="depId"
                type="button"
                class="dep-link down"
                @click="emit('select-token', depId, true)"
              >
                {{ doc?.tokens[depId]?.name || depId }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- All Variables Tab -->
    <div class="tab-content" :class="{ active: tab === 'variables' }">
      <div class="vars-search-wrap">
        <input
          v-model="searchQuery"
          type="text"
          class="text-input full-width"
          placeholder="Filter variables or formulas..."
        />
      </div>
      <div class="vars-list">
        <span v-if="filteredTokens.length === 0" class="muted">No matching variables.</span>
        <div
          v-for="tok in filteredTokens"
          :key="tok.id"
          class="var-card"
          :class="{ selected: tok.id === selectedTokenId }"
          @click="emit('select-token', tok.id, true); emit('update:tab', 'inspector')"
        >
          <div class="var-card-top">
            <span class="var-card-name">
              <span class="var-dot" :style="{ background: tok.kind === 'formula' ? '#059669' : '#2563eb' }" />
              {{ tok.name }}
            </span>
            <span class="var-card-val mono">
              {{ evalResults.get(tok.id)?.formatted || '""' }}
            </span>
          </div>
          <div class="var-card-meta mono">
            {{ tok.kind === 'formula' ? `= ${tok.formula}` : `input: ${tok.value}` }}
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>
