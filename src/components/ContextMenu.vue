<script setup lang="ts">
defineProps<{
  open: boolean
  mode: 'selection' | 'token'
  left: number
  top: number
  tokenKind?: 'var' | 'formula'
}>()

const emit = defineEmits<{
  (e: 'make-var'): void
  (e: 'make-formula'): void
  (e: 'paste'): void
  (e: 'copy-value'): void
  (e: 'copy-name'): void
  (e: 'unlink'): void
  (e: 'delete'): void
}>()
</script>

<template>
  <div
    v-if="open"
    class="context-menu"
    :class="{ 'is-compact': mode === 'selection' }"
    :style="{ left: `${left}px`, top: `${top}px` }"
    role="menu"
    @mousedown.stop
  >
    <div v-if="mode === 'selection'" class="ctx-group">
      <button type="button" class="ctx-item pop-var" role="menuitem" @mousedown.prevent @click="emit('make-var')">
        <span class="pop-dot var" />
        <span>Variable</span>
      </button>
      <div class="ctx-inline-sep" aria-hidden="true" />
      <button type="button" class="ctx-item pop-fx" role="menuitem" @mousedown.prevent @click="emit('make-formula')">
        <span class="pop-dot fx" />
        <span>Formula</span>
      </button>
    </div>

    <div v-else class="ctx-group">
      <button type="button" class="ctx-item" role="menuitem" @click="emit('paste')">
        <span>{{ tokenKind === 'formula' ? 'Paste into formula' : 'Paste value' }}</span>
        <kbd>Ctrl+V</kbd>
      </button>
      <div class="ctx-sep" />
      <button type="button" class="ctx-item" role="menuitem" @click="emit('copy-value')">
        <span>Copy result</span>
      </button>
      <button type="button" class="ctx-item" role="menuitem" @click="emit('copy-name')">
        <span>Copy variable name</span>
      </button>
      <div class="ctx-sep" />
      <button type="button" class="ctx-item" role="menuitem" @click="emit('unlink')">
        <span>Unlink to plain text</span>
      </button>
      <button type="button" class="ctx-item danger" role="menuitem" @click="emit('delete')">
        <span>Delete token</span>
      </button>
    </div>
  </div>
</template>
