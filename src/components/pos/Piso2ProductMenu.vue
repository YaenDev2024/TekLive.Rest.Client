<script setup lang="ts">
/**
 * Piso2ProductMenu · agregar productos a la cuenta de una mesa (réplica del
 * AccountProductsMenu del legacy CrazyWings).
 *
 * Se abre como hoja sobre el panel de cuentas. Buscador + categorías + grid de
 * productos. Al tocar uno:
 * - sin grupos de opciones → se agrega 1 unidad directo;
 * - con grupos → stepper de opciones (min/max por grupo, precio que suma).
 *
 * NO usa el carrito de Piso 1: las líneas van a la cuenta de la mesa, que es
 * otro modelo (se cobra desde caja, no desde el POS).
 */
import { computed, onMounted, ref } from 'vue'
import { CirclePlus, Loader2, Minus, Plus, Search, Soup, X } from 'lucide-vue-next'
import type { CatalogOptionGroup, CatalogTemplate } from '../../api/pos-types'
import { POS_PLANT_ID, useCatalogStore } from '../../stores/catalog'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{ tableName: string }>()
const emit = defineEmits<{ close: []; add: [line: {
  productId: number
  productName: string
  quantity: number
  unitPrice: number
  selectedOptions: string[]
  notes: string | null
}] }>()

const catalog = useCatalogStore()
const toast = useToastStore()

const search = ref('')
const categoryId = ref<number | null>(null)

/** Producto con grupos de opciones abierto en el stepper. */
const picking = ref<CatalogTemplate | null>(null)
const selections = ref<Map<number, CatalogOptionValueEx[]>>(new Map())
const qty = ref(1)
const note = ref('')

type CatalogOptionValueEx = { id: number; name: string; price: number }

const categories = computed(() => catalog.catalog?.categories ?? [])

const products = computed<CatalogTemplate[]>(() => {
  const all = catalog.catalog?.templates ?? []
  const term = search.value.trim().toLowerCase()
  return all.filter((t) => {
    if (categoryId.value != null && t.categoryId !== categoryId.value) return false
    if (term === '') return true
    return t.name.toLowerCase().includes(term)
  })
})

onMounted(() => {
  void catalog.fetchCatalog(POS_PLANT_ID)
})

function openProduct(t: CatalogTemplate): void {
  if (t.optionGroups.length === 0) {
    addLine(t, 1, '', 0)
    return
  }
  picking.value = t
  selections.value = new Map(t.optionGroups.map((g) => [g.id, [] as CatalogOptionValueEx[]]))
  qty.value = 1
  note.value = ''
}

/** Precio unitario = base + modificadores de las opciones elegidas. */
const unitPrice = computed(() => {
  if (!picking.value) return 0
  let price = picking.value.basePrice
  for (const values of selections.value.values()) {
    for (const v of values) price += v.price
  }
  return price
})

/** Grupos que exigen selección y aún no la tienen. */
const missingGroups = computed<CatalogOptionGroup[]>(() => {
  if (!picking.value) return []
  return picking.value.optionGroups.filter((g) => {
    const chosen = selections.value.get(g.id) ?? []
    return chosen.length < g.minSelect
  })
})

const canConfirm = computed(() => missingGroups.value.length === 0)

function toggleValue(group: CatalogOptionGroup, value: CatalogOptionValueEx): void {
  const current = selections.value.get(group.id) ?? []
  const exists = current.some((v) => v.id === value.id)

  let next: CatalogOptionValueEx[]
  if (exists) {
    next = current.filter((v) => v.id !== value.id)
  } else {
    // min=max=1 se comporta como radio: una sola opción por grupo.
    if (group.maxSelect === 1) next = [value]
    else if (current.length >= group.maxSelect) return
    else next = [...current, value]
  }

  const map = new Map(selections.value)
  map.set(group.id, next)
  selections.value = map
}

function groupCount(groupId: number): number {
  return (selections.value.get(groupId) ?? []).length
}

function stepQty(delta: number): void {
  const next = qty.value + delta
  if (next >= 1 && next <= 50) qty.value = next
}

function summarize(): string {
  const names: string[] = []
  for (const values of selections.value.values()) {
    for (const v of values) names.push(v.name)
  }
  return names.join(' · ')
}

function confirmPicking(): void {
  const t = picking.value
  if (!t || !canConfirm.value) return

  // El legacy guarda los NOMBRES legibles de las opciones en la línea de la
  // cuenta (AccountItem.selectedOptions es List<String>, no ids).
  const options = summarize()

  addLine(t, qty.value, options, 0)
  picking.value = null
}

function addLine(
  t: CatalogTemplate,
  quantity: number,
  optionsSummary: string,
  extra: number,
): void {
  emit('add', {
    productId: t.id,
    productName: t.name,
    quantity,
    unitPrice: t.basePrice + extra,
    // El legacy guarda los nombres legibles para pintarlos bajo el producto.
    selectedOptions: optionsSummary ? optionsSummary.split(' · ') : [],
    notes: note.value.trim() || null,
  })
  toast.success(`${t.name} agregado`)
}
</script>

<template>
  <div class="p2menu" role="dialog" aria-modal="true">
    <div class="p2menu__sheet">
      <header class="p2menu__head">
        <div>
          <h2>Agregar producto</h2>
          <p>{{ tableName }}</p>
        </div>
        <button type="button" class="p2menu__x" aria-label="Cerrar" @click="emit('close')">
          <X :size="18" />
        </button>
      </header>

      <div class="p2menu__search">
        <Search :size="16" />
        <input v-model="search" type="text" placeholder="Buscar producto…" />
      </div>

      <div class="p2menu__cats">
        <button
          type="button"
          class="p2menu__cat"
          :class="{ 'p2menu__cat--on': categoryId == null }"
          @click="categoryId = null"
        >
          Todos
        </button>
        <button
          v-for="c in categories"
          :key="c.id"
          type="button"
          class="p2menu__cat"
          :class="{ 'p2menu__cat--on': categoryId === c.id }"
          @click="categoryId = c.id"
        >
          {{ c.name }}
        </button>
      </div>

      <div class="p2menu__grid">
        <p v-if="catalog.loading" class="p2menu__msg">
          <Loader2 :size="20" class="p2menu__spin" /> Cargando catálogo…
        </p>
        <p v-else-if="products.length === 0" class="p2menu__msg">
          <Soup :size="22" /> Sin productos para este filtro.
        </p>
        <button
          v-for="t in products"
          :key="t.id"
          type="button"
          class="p2menu__card"
          @click="openProduct(t)"
        >
          <span class="p2menu__card-name">{{ t.name }}</span>
          <span class="p2menu__card-price">${{ t.basePrice.toFixed(2) }}</span>
          <span class="p2menu__card-plus"><CirclePlus :size="17" /></span>
        </button>
      </div>
    </div>

    <!-- Stepper de opciones -->
    <div v-if="picking" class="p2opt">
      <div class="p2opt__card">
        <header class="p2opt__head">
          <div>
            <h3>{{ picking.name }}</h3>
            <p>${{ unitPrice.toFixed(2) }} c/u</p>
          </div>
          <button type="button" class="p2menu__x" @click="picking = null">
            <X :size="18" />
          </button>
        </header>

        <div class="p2opt__body">
          <section v-for="g in picking.optionGroups" :key="g.id" class="p2opt__group">
            <p class="p2opt__gname">
              {{ g.name }}
              <small>
                {{
                  g.minSelect === g.maxSelect
                    ? `Elige ${g.minSelect}`
                    : `Elige entre ${g.minSelect} y ${g.maxSelect}`
                }}
              </small>
            </p>
            <div class="p2opt__values">
              <button
                v-for="v in g.values"
                :key="v.id"
                type="button"
                class="p2opt__value"
                :class="{ 'p2opt__value--on': (selections.get(g.id) ?? []).some((s) => s.id === v.id) }"
                @click="toggleValue(g, v)"
              >
                <span>{{ v.name }}</span>
                <small v-if="v.price > 0">+${{ v.price.toFixed(2) }}</small>
                <span v-if="groupCount(g.id) && (selections.get(g.id) ?? []).some((s) => s.id === v.id)" class="p2opt__check">✓</span>
              </button>
            </div>
          </section>

          <label class="p2opt__note">
            <span>Nota (opcional)</span>
            <input v-model="note" type="text" maxlength="200" placeholder="Sin cebolla, término medio…" />
          </label>
        </div>

        <footer class="p2opt__foot">
          <div class="p2opt__qty">
            <button type="button" :disabled="qty <= 1" @click="stepQty(-1)"><Minus :size="15" /></button>
            <strong>{{ qty }}</strong>
            <button type="button" :disabled="qty >= 50" @click="stepQty(1)"><Plus :size="15" /></button>
          </div>
          <button
            type="button"
            class="p2opt__add"
            :disabled="!canConfirm"
            :title="canConfirm ? '' : `Falta elegir en: ${missingGroups.map((g) => g.name).join(', ')}`"
            @click="confirmPicking"
          >
            Agregar · ${{ (unitPrice * qty).toFixed(2) }}
          </button>
        </footer>
      </div>
    </div>
  </div>
</template>

<style scoped>
.p2menu {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(0, 0, 0, 0.6);
}
.p2menu__sheet {
  display: flex;
  flex-direction: column;
  width: min(920px, 100%);
  max-height: 78vh;
  border-radius: 16px 16px 0 0;
  background: var(--bg-surface);
  border: 1px solid #3a3a3a;
  border-bottom: 0;
  overflow: hidden;
}
.p2menu__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid #333;
}
.p2menu__head h2 { margin: 0; font-size: 16px; font-weight: 700; }
.p2menu__head p { margin: 2px 0 0; font-size: 11px; color: var(--text-2); }
.p2menu__x {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 0;
  border-radius: 8px;
  background: #333;
  color: var(--text-2);
  cursor: pointer;
}

.p2menu__search {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 16px 0;
  padding: 0 12px;
  border: 1px solid #444;
  border-radius: 10px;
  background: #2b2b2b;
  color: var(--text-2);
}
.p2menu__search input {
  flex: 1;
  padding: 10px 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: 13px;
  outline: none;
}

.p2menu__cats {
  display: flex;
  gap: 6px;
  padding: 10px 16px;
  overflow-x: auto;
  border-bottom: 1px solid #2f2f2f;
}
.p2menu__cat {
  flex: none;
  padding: 6px 12px;
  border: 1px solid #444;
  border-radius: 999px;
  background: #2b2b2b;
  color: var(--text-2);
  font-size: 12px;
  cursor: pointer;
}
.p2menu__cat--on {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
  font-weight: 600;
}

.p2menu__grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
  padding: 12px 16px 18px;
}
.p2menu__msg {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 30px 0;
  color: var(--text-2);
  font-size: 13px;
}
.p2menu__spin { animation: p2menu-spin 0.9s linear infinite; }
@keyframes p2menu-spin { to { transform: rotate(360deg); } }

.p2menu__card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px;
  border: 1px solid #3d3d3d;
  border-radius: 12px;
  background: #262626;
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.p2menu__card:hover { border-color: var(--primary); background: #2e2a28; }
.p2menu__card-name { font-size: 13px; font-weight: 600; }
.p2menu__card-price { font-size: 12px; color: var(--primary); font-weight: 700; }
.p2menu__card-plus {
  position: absolute;
  right: 8px;
  bottom: 8px;
  color: var(--text-2);
}

/* Stepper de opciones (encima de la hoja) */
.p2opt {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.65);
}
.p2opt__card {
  display: flex;
  flex-direction: column;
  width: min(520px, 100%);
  max-height: 88vh;
  border-radius: 14px;
  background: var(--bg-surface);
  border: 1px solid #3a3a3a;
  overflow: hidden;
}
.p2opt__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid #333;
}
.p2opt__head h3 { margin: 0; font-size: 15px; font-weight: 700; }
.p2opt__head p { margin: 2px 0 0; font-size: 12px; color: var(--primary); font-weight: 600; }
.p2opt__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px;
}
.p2opt__group { margin-bottom: 16px; }
.p2opt__gname {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 700;
}
.p2opt__gname small {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-2);
}
.p2opt__values {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 8px;
}
.p2opt__value {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 12px;
  border: 1.5px solid #444;
  border-radius: 10px;
  background: #2b2b2b;
  color: var(--text);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.p2opt__value small { font-size: 11px; color: var(--primary); font-weight: 600; }
.p2opt__value--on {
  border-color: var(--primary);
  background: var(--primary-soft);
  color: var(--primary);
}
.p2opt__check {
  position: absolute;
  top: 6px;
  right: 8px;
  font-size: 11px;
  color: var(--primary);
  font-weight: 700;
}
.p2opt__note { display: block; }
.p2opt__note span {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--text-2);
}
.p2opt__note input {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #444;
  border-radius: 9px;
  background: #2b2b2b;
  color: var(--text);
  font-size: 13px;
}
.p2opt__note input:focus { outline: none; border-color: var(--primary); }

.p2opt__foot {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-top: 1px solid #333;
}
.p2opt__qty {
  display: flex;
  align-items: center;
  gap: 8px;
}
.p2opt__qty button {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid #4a4a4a;
  border-radius: 8px;
  background: #2b2b2b;
  color: var(--text);
  cursor: pointer;
}
.p2opt__qty button:disabled { opacity: 0.4; cursor: not-allowed; }
.p2opt__qty strong { min-width: 22px; text-align: center; font-size: 15px; }
.p2opt__add {
  flex: 1;
  padding: 11px;
  border: 0;
  border-radius: 9px;
  background: var(--primary);
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.p2opt__add:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
