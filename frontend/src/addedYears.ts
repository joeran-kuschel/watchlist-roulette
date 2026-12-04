import { computed, ref, type Ref } from 'vue'
import { getAddedYears } from './api'

/**
 * The years in which films were added, for a "Year added" list. `selected` stays in the list even when the
 * backend does not know it (a year from the URL, or a film that was deleted meanwhile), so the choice is not
 * silently changed. If the question fails the list holds only "Any year": a filter that is missing its choices
 * is better than an error on the whole screen.
 */
export function useAddedYears(watched: 'all' | 'false', selected: () => number | null) {
  const loaded: Ref<number[]> = ref([])
  getAddedYears(watched)
    .then((answer) => (loaded.value = answer.years))
    .catch(() => {})
  return computed(() => {
    const year = selected()
    return year === null || loaded.value.includes(year)
      ? loaded.value
      : [...loaded.value, year].sort((a, b) => b - a)
  })
}
