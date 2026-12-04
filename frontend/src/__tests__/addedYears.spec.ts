import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useAddedYears } from '../addedYears'
import { ApiError } from '../api'

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  getAddedYears: vi.fn<typeof import('../api').getAddedYears>(),
}))
const api = await import('../api')
const mocked = vi.mocked(api)

beforeEach(() => {
  vi.resetAllMocks()
  mocked.getAddedYears.mockResolvedValue({ years: [2022, 2020] })
})

describe('useAddedYears', () => {
  it('is empty until the years are loaded, then holds them as the backend sent them', async () => {
    const years = useAddedYears('all', () => null)
    expect(years.value).toEqual([])
    await flushPromises()
    expect(years.value).toEqual([2022, 2020])
  })

  it('asks for the given watched scope exactly once', async () => {
    useAddedYears('false', () => null)
    await flushPromises()
    expect(mocked.getAddedYears).toHaveBeenCalledTimes(1)
    expect(mocked.getAddedYears).toHaveBeenCalledWith('false')
  })

  it('keeps a selected year the backend does not know, in newest-first order', async () => {
    const years = useAddedYears('all', () => 2021)
    await flushPromises()
    expect(years.value).toEqual([2022, 2021, 2020])
  })

  it('does not list a known selected year twice', async () => {
    const years = useAddedYears('all', () => 2020)
    await flushPromises()
    expect(years.value).toEqual([2022, 2020])
  })

  it('keeps the selected year while the list is still loading or failed to load', async () => {
    mocked.getAddedYears.mockRejectedValue(new ApiError(0, 'The server could not be reached'))
    const years = useAddedYears('all', () => 2021)
    await flushPromises()
    expect(years.value).toEqual([2021])
  })

  it('swallows a failed load and leaves an empty list', async () => {
    mocked.getAddedYears.mockRejectedValue(new ApiError(500, 'Boom'))
    const years = useAddedYears('all', () => null)
    await flushPromises()
    expect(years.value).toEqual([])
  })

  it('follows a changing selection without asking the backend again', async () => {
    const selected = ref<number | null>(null)
    const years = useAddedYears('all', () => selected.value)
    await flushPromises()
    selected.value = 2019
    expect(years.value).toEqual([2022, 2020, 2019])
    selected.value = null
    expect(years.value).toEqual([2022, 2020])
    expect(mocked.getAddedYears).toHaveBeenCalledTimes(1)
  })
})
