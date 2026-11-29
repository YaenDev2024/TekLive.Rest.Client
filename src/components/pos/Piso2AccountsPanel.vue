<script setup lang="ts">
/**
 * Piso2AccountsPanel · cuentas de una mesa (réplica del TableAccountsPanel del
 * legacy CrazyWings).
 *
 * Se dibuja como panel lateral de PosPiso2View cuando hay una mesa con sesión
 * abierta. Encabezado con nombre de cuenta + total, tabs de cuentas cuando la
 * mesa está dividida, lista de productos y barra de acciones.
 *
 * El total SIEMPRE sale de `calculatedTotal` (lo recalcula el servidor). El
 * `totalAmount` del blob puede venir desfasado tras una edición y usarlo haría
 * que caja cobre de más.
 */
import { computed, ref } from 'vue'
import {
  Check, CircleAlert, Loader2, Lock, Pencil, Plus, Receipt, Trash2,
  Users, Wallet, X,
} from 'lucide-vue-next'
import {
  closeTableSession, requestTableAccounts, saveTableAccounts,
  type RestTableAccountItem, type RestTableAccounts,
} from '../../api/rest'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  data: RestTableAccounts
  /** Solo un admin puede tocar una cuenta con pre-cuenta ya solicitada. */
  isAdmin: boolean
}>()

const emit = defineEmits<{
  /** Algo cambió y el plano debe recargarse (mesa liberada, total nuevo). */
  refresh: []
  /** Cerrar el panel (volver al plano de mesas). */
  close: []
  /** Abrir el menú de productos para sumar a la cuenta activa. */
  addProducts: []
}>()

const toast = useToastStore()

const accounts = computed(() => props.data.accounts ?? [])

const activeId = ref<string | null>(accounts.value[0]?.id ?? null)

/** La cuenta activa; si desapareció (se borró), cae a la primera. */
const active = computed<RestTableAccountItem | null>(() => {
  const list = accounts.value
  if (list.length === 0) return null
  return list.find((a) => a.id === activeId.value) ?? list[0]
})

const anyRequested = computed(() => accounts.value.some((a) => a.requested))

/** Bloqueado para agregar productos: pre-cuenta pedida y no es admin. */
const lockedForEdits = computed(
  () => active.value != null && (active.value.requested || anyRequested.value) && !props.isAdmin,
)

const totalMesa = computed(() =>
  accounts.value
    .filter((a) => a.status !== 'closed')
    .reduce((sum, a) => sum + a.calculatedTotal, 0),
)

const busy = ref(false)

async function persist(next: RestTableAccountItem[]): Promise<void> {
  busy.value = true
  try {
    await saveTableAccounts(props.data.tableId, next)
    emit('refresh')
  } catch (e) {
    toast.error(messageOf(e, 'No se pudieron guardar las cuentas.'))
  } finally {
    busy.value = false
  }
}

async function onRequestAccount(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    // Sin ids se marcan todas las abiertas, igual que el "todas" del legacy.
    await requestTableAccounts(props.data.tableId)
    toast.success('Cuenta solicitada')
    emit('refresh')
  } catch (e) {
    toast.error(messageOf(e, 'No se pudo solicitar la cuenta.'))
  } finally {
    busy.value = false
  }
}

async function onCloseTable(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await closeTableSession(props.data.tableId)
    toast.success('Mesa cerrada')
    emit('refresh')
    emit('close')
  } catch (e) {
    toast.error(messageOf(e, 'No se pudo cerrar la mesa.'))
  } finally {
    busy.value = false
  }
}

async function onRemoveLine(lineId: string): Promise<void> {
  const account = active.value
  if (!account || lockedForEdits.value) return

  const next = accounts.value.map((a) =>
    a.id !== account.id
      ? a
      : { ...a, items: a.items.filter((i) => i.id !== lineId) },
  )
  await persist(next)
}

async function onRename(): Promise<void> {
  const account = active.value
  if (!account) return
  const name = window.prompt('Nombre de la cuenta', account.name)?.trim()
  if (!name || name === account.name) return

  const next = accounts.value.map((a) => (a.id === account.id ? { ...a, name } : a))
  await persist(next)
}

async function onAddAccount(): Promise<void> {
  if (accounts.value.length >= 4) return
  const name = window.prompt('Nombre de la nueva cuenta', `Cuenta ${accounts.value.length + 1}`)?.trim()
  if (!name) return

  const next: RestTableAccountItem[] = [
    ...accounts.value,
    {
      id: cryptoRandomId(),
      tableId: props.data.tableId,
      name,
      linkedOrderId: null,
      personCount: [],
      items: [],
      status: 'active',
      requested: false,
      totalAmount: null,
      createdAt: new Date().toISOString(),
      closedAt: null,
      calculatedTotal: 0,
    },
  ]
  await persist(next)
}

async function onRemoveAccount(): Promise<void> {
  const account = active.value
  if (!account || accounts.value.length <= 1) return
  if (account.items.length > 0) {
    toast.error('La cuenta tiene productos; vacíala antes de eliminarla.')
    return
  }
  if (!window.confirm(`¿Eliminar "${account.name}"?`)) return

  const next = accounts.value.filter((a) => a.id !== account.id)
  activeId.value = next[0]?.id ?? null
  await persist(next)
}

/** Id local de 32 hex: mismo formato que genera el legacy. */
function cryptoRandomId(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function messageOf(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback
}

function money(v: number): string {
  return `$${v.toFixed(2)}`
}
</script>

<template>
  <aside class="p2acc">
    <header class="p2acc-head">
      <div class="p2acc-head__row">
        <div class="p2acc-head__id">
          <span class="p2acc-badge"><Users :size="16" /></span>
          <div>
            <h2 class="p2acc-title">
              {{ data.tableName }}<template v-if="active"> — {{ active.name }}</template>
            </h2>
            <p class="p2acc-sub">
              <template v-if="data.customerName">{{ data.customerName }} · </template>
              {{ data.personCount ?? 0 }} persona(s)
            </p>
          </div>
        </div>
        <span class="p2acc-total">{{ money(active?.calculatedTotal ?? 0) }}</span>
      </div>

      <div class="p2acc-actions">
        <button
          type="button"
          class="p2acc-btn"
          :class="anyRequested ? 'p2acc-btn--ok' : 'p2acc-btn--warn'"
          :disabled="busy || !active"
          @click="onRequestAccount"
        >
          <Loader2 v-if="busy" :size="15" class="p2acc-spin" />
          <Receipt v-else :size="15" />
          Solicitar cuenta
        </button>
        <button
          type="button"
          class="p2acc-btn p2acc-btn--danger"
          :disabled="busy"
          @click="onCloseTable"
        >
          <X :size="15" /> Cerrar mesa
        </button>
        <button type="button" class="p2acc-btn" @click="emit('close')">
          Volver a mesas
        </button>
      </div>
    </header>

    <!-- Tabs de cuentas: solo cuando la mesa está dividida. -->
    <div v-if="accounts.length > 1" class="p2acc-tabs">
      <button
        v-for="a in accounts"
        :key="a.id"
        type="button"
        class="p2acc-tab"
        :class="{
          'p2acc-tab--active': a.id === (active?.id ?? ''),
          'p2acc-tab--requested': a.requested && a.status !== 'closed',
          'p2acc-tab--closed': a.status === 'closed',
        }"
        @click="activeId = a.id"
      >
        <span>{{ a.name }}</span>
        <Check v-if="a.requested && a.status !== 'closed'" :size="11" />
        <Lock v-if="a.status === 'closed'" :size="11" />
        <strong>{{ money(a.calculatedTotal) }}</strong>
      </button>
    </div>

    <div v-if="data.accountsParseError" class="p2acc-banner p2acc-banner--warn">
      <CircleAlert :size="16" />
      <span>{{ data.accountsParseError }}</span>
    </div>

    <div v-if="active?.status === 'closed'" class="p2acc-banner p2acc-banner--ok">
      <Check :size="16" /> Esta cuenta ya fue pagada en caja
    </div>

    <!-- Lista de productos de la cuenta activa -->
    <div class="p2acc-list">
      <p v-if="!active || active.items.length === 0" class="p2acc-empty">
        <Wallet :size="26" />
        <span>La cuenta está vacía.</span>
        <small>Agrega productos con el botón «Producto».</small>
      </p>

      <article v-for="line in active?.items ?? []" :key="line.id" class="p2acc-line">
        <div class="p2acc-line__qty">{{ line.quantity }}x</div>
        <div class="p2acc-line__body">
          <p class="p2acc-line__name">{{ line.productName }}</p>
          <p v-if="line.selectedOptions.length" class="p2acc-line__opts">
            {{ line.selectedOptions.join(' · ') }}
          </p>
          <p v-if="line.notes" class="p2acc-line__notes">{{ line.notes }}</p>
          <p class="p2acc-line__unit">{{ money(line.unitPrice) }} c/u</p>
        </div>
        <div class="p2acc-line__right">
          <span class="p2acc-line__total">{{ money(line.totalPrice) }}</span>
          <button
            type="button"
            class="p2acc-line__del"
            :disabled="lockedForEdits || busy"
            :title="lockedForEdits ? 'Cuenta solicitada: solo un administrador puede editarla' : 'Quitar'"
            @click="onRemoveLine(line.id)"
          >
            <Trash2 :size="14" />
          </button>
        </div>
      </article>
    </div>

    <footer class="p2acc-foot">
      <button
        type="button"
        class="p2acc-add"
        :disabled="lockedForEdits || busy || active?.status === 'closed'"
        :title="lockedForEdits ? 'Cuenta solicitada: solo un administrador puede agregar productos' : ''"
        @click="emit('addProducts')"
      >
        <Plus :size="17" /> Producto
      </button>
      <button type="button" class="p2acc-icon" title="Renombrar" @click="onRename">
        <Pencil :size="16" />
      </button>
      <button
        v-if="accounts.length < 4"
        type="button"
        class="p2acc-icon"
        title="Nueva cuenta"
        @click="onAddAccount"
      >
        <Wallet :size="16" />
      </button>
      <button
        v-if="accounts.length > 1"
        type="button"
        class="p2acc-icon p2acc-icon--danger"
        title="Eliminar cuenta"
        @click="onRemoveAccount"
      >
        <Trash2 :size="16" />
      </button>
      <span class="p2acc-foot__total">
        Mesa: <strong>{{ money(totalMesa) }}</strong>
      </span>
    </footer>
  </aside>
</template>

<style scoped>
.p2acc {
  display: flex;
  flex-direction: column;
  width: 360px;
  flex: 0 0 360px;
  min-height: 0;
  background: var(--bg-surface);
  border-left: 1px solid #333;
}

.p2acc-head {
  padding: 12px;
  background: rgba(255, 87, 34, 0.15);
  border-bottom: 1px solid #333;
}
.p2acc-head__row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.p2acc-head__id {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.p2acc-badge {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 10px;
  background: var(--primary-soft);
  color: var(--primary);
}
.p2acc-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.p2acc-sub {
  margin: 2px 0 0;
  font-size: 11px;
  color: var(--text-2);
}
.p2acc-total {
  flex: none;
  padding: 5px 10px;
  border-radius: 8px;
  background: var(--primary);
  color: #fff;
  font-size: 15px;
  font-weight: 700;
}

.p2acc-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}
.p2acc-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 10px;
  border: 0;
  border-radius: 8px;
  background: #3a3a3a;
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.p2acc-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.p2acc-btn--warn { background: #b8860b; color: #fff; }
.p2acc-btn--ok { background: #2e7d32; color: #fff; }
.p2acc-btn--danger { background: #8b2020; color: #fff; }
.p2acc-spin { animation: p2acc-spin 0.9s linear infinite; }
@keyframes p2acc-spin { to { transform: rotate(360deg); } }

.p2acc-tabs {
  display: flex;
  gap: 6px;
  padding: 8px;
  overflow-x: auto;
  border-bottom: 1px solid #333;
}
.p2acc-tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 6px 10px;
  border: 1.5px solid #444;
  border-radius: 8px;
  background: #2c2c2c;
  color: var(--text-2);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.p2acc-tab strong { font-size: 10px; }
.p2acc-tab--active {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}
.p2acc-tab--requested { border-color: #4caf50; }
.p2acc-tab--closed { opacity: 0.55; }

.p2acc-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  font-size: 12px;
  font-weight: 600;
}
.p2acc-banner--warn { background: rgba(255, 193, 7, 0.14); color: #ffc107; }
.p2acc-banner--ok { background: #1b3d20; color: #66bb6a; }

.p2acc-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
}
.p2acc-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  margin: 40px 12px;
  color: var(--text-2);
  font-size: 13px;
  text-align: center;
}
.p2acc-empty small { font-size: 11px; opacity: 0.8; }

.p2acc-line {
  display: flex;
  gap: 8px;
  padding: 8px 10px;
  margin-bottom: 4px;
  border-radius: 8px;
  background: #2c2c2c;
}
.p2acc-line__qty {
  flex: none;
  font-size: 12px;
  font-weight: 700;
  color: var(--primary);
}
.p2acc-line__body { flex: 1; min-width: 0; }
.p2acc-line__name {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}
.p2acc-line__opts,
.p2acc-line__notes {
  margin: 1px 0 0;
  font-size: 11px;
  color: var(--text-2);
  font-style: italic;
}
.p2acc-line__unit {
  margin: 2px 0 0;
  font-size: 10px;
  color: var(--text-2);
}
.p2acc-line__right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  flex: none;
}
.p2acc-line__total { font-size: 13px; font-weight: 700; }
.p2acc-line__del {
  padding: 3px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #ef5350;
  cursor: pointer;
}
.p2acc-line__del:disabled { opacity: 0.35; cursor: not-allowed; }

.p2acc-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-top: 1px solid #333;
}
.p2acc-add {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 1;
  min-width: 120px;
  padding: 10px;
  border: 0;
  border-radius: 8px;
  background: var(--primary);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.p2acc-add:disabled { background: #555; color: #999; cursor: not-allowed; }
.p2acc-icon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: 8px;
  background: #333;
  color: var(--text-2);
  cursor: pointer;
}
.p2acc-icon--danger { color: #ef5350; }
.p2acc-foot__total {
  width: 100%;
  padding-top: 6px;
  border-top: 1px dashed #3a3a3a;
  font-size: 12px;
  color: var(--text-2);
  text-align: right;
}
.p2acc-foot__total strong { color: var(--text); font-size: 14px; }

@media (max-width: 899px) {
  .p2acc {
    width: auto;
    flex: 0 0 auto;
    max-height: 55vh;
    border-left: 0;
    border-top: 1px solid #333;
  }
}
</style>
