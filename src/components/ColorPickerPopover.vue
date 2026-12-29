<script setup lang="ts">
import { ref, watch } from 'vue'
import { hexToHsv, hsvToHex, normalizeColorToHex } from '../utils/color'

const props = defineProps<{
  open: boolean
  left: number
  top: number
  currentColor: string
  documentColors: string[]
}>()

const emit = defineEmits<{
  (e: 'pick', hex: string, commit: boolean): void
  (e: 'reset'): void
  (e: 'close'): void
}>()

const svArea = ref<HTMLElement | null>(null)
const hsv = ref(hexToHsv(props.currentColor))
const hexInput = ref(props.currentColor)
let draggingSv = false

watch(() => props.open, (isOpen) => {
  if (isOpen) {
    hsv.value = hexToHsv(props.currentColor)
    hexInput.value = hsvToHex(hsv.value.h, hsv.value.s, hsv.value.v)
  }
})

function currentHex() {
  return hsvToHex(hsv.value.h, hsv.value.s, hsv.value.v)
}

function updateSvFromEvent(e: PointerEvent) {
  if (!svArea.value) return
  const rect = svArea.value.getBoundingClientRect()
  const s = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
  const v = Math.min(1, Math.max(0, 1 - (e.clientY - rect.top) / rect.height))
  hsv.value = { ...hsv.value, s, v }
  const hex = currentHex()
  hexInput.value = hex
  emit('pick', hex, false)
}

function onSvPointerDown(e: PointerEvent) {
  e.preventDefault()
  draggingSv = true
  try { svArea.value?.setPointerCapture(e.pointerId) } catch { /* ignore */ }
  updateSvFromEvent(e)
}

function onSvPointerMove(e: PointerEvent) {
  if (!draggingSv) return
  updateSvFromEvent(e)
}

function onSvPointerUp() {
  if (!draggingSv) return
  draggingSv = false
  emit('pick', currentHex(), true)
}

function onHueInput(e: Event) {
  const h = Number((e.target as HTMLInputElement).value) || 0
  hsv.value = { ...hsv.value, h }
  const hex = currentHex()
  hexInput.value = hex
  emit('pick', hex, false)
}

function onHueChange() {
  emit('pick', currentHex(), true)
}

function onHexInput() {
  const norm = normalizeColorToHex(hexInput.value)
  if (norm) {
    hsv.value = hexToHsv(norm)
  }
}

function onApplyHex() {
  const hex = normalizeColorToHex(hexInput.value) || currentHex()
  hsv.value = hexToHsv(hex)
  hexInput.value = hex
  emit('pick', hex, true)
  emit('close')
}

function onSelectSwatch(hex: string) {
  hsv.value = hexToHsv(hex)
  hexInput.value = hex
  emit('pick', hex, true)
  emit('close')
}
</script>

<template>
  <div
    v-if="open"
    class="color-popover"
    :style="{ left: `${left}px`, top: `${top}px` }"
    role="dialog"
    aria-label="Text color picker"
    @mousedown.stop
  >
    <div
      ref="svArea"
      class="color-sv-area"
      :style="{ backgroundColor: `hsl(${Math.round(hsv.h)}, 100%, 50%)` }"
      aria-label="Saturation and brightness"
      @pointerdown="onSvPointerDown"
      @pointermove="onSvPointerMove"
      @pointerup="onSvPointerUp"
    >
      <div
        class="color-sv-cursor"
        :style="{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }"
      />
    </div>

    <input
      type="range"
      class="color-hue-slider"
      min="0"
      max="360"
      :value="Math.round(hsv.h)"
      aria-label="Hue"
      @input="onHueInput"
      @change="onHueChange"
    />

    <div class="color-hex-row">
      <span class="color-preview-dot" :style="{ background: currentHex() }" />
      <input
        v-model="hexInput"
        type="text"
        class="text-input mono color-hex-input"
        maxlength="7"
        spellcheck="false"
        aria-label="Hex color"
        @input="onHexInput"
        @keydown.enter.prevent="onApplyHex"
      />
      <button
        type="button"
        class="tiny-btn color-apply-btn"
        @mousedown.prevent
        @click="onApplyHex"
      >
        Apply
      </button>
    </div>

    <div v-if="documentColors.length > 0" class="doc-colors-section">
      <div class="doc-colors-label">Used in document</div>
      <div class="doc-colors-grid">
        <button
          v-for="hex in documentColors"
          :key="hex"
          type="button"
          class="doc-color-swatch"
          :style="{ background: hex }"
          :title="hex"
          :aria-label="`Apply color ${hex}`"
          @mousedown.prevent
          @click="onSelectSwatch(hex)"
        />
      </div>
    </div>

    <div class="color-pop-sep" />
    <button
      type="button"
      class="color-pop-action"
      @mousedown.prevent
      @click="emit('reset'); emit('close')"
    >
      <span class="color-pop-default-dot" />
      <span>Default color</span>
    </button>
  </div>
</template>
