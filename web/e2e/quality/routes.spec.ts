import { common } from '../../src/i18n/common.id'
import { nav } from '../../src/i18n/nav.id'
import { openAfter } from '../history'
import { expect, test } from '../support'
import { busyDay, placesOf } from './places'

const { places, unknown } = await placesOf()

test('every page has an address in this run', () => expect(unknown, 'add an example to ADDRESSES in places.ts').toEqual([]))

/** Several pages in one browser window, because the history of the bank takes longer than a page. */
const users = [...new Set(places.map(({ user }) => user))]
for (const user of users)
  test(`pages of ${user}`, async ({ page, bank, say }) => {
    await openAfter(bank, user, '/', busyDay)
    for (const { code, path } of places.filter((place) => place.user === user)) {
      await test.step(path, async () => {
        await bank.open(path)
        // A page that is refused or missing would pass every check of its layout.
        for (const heading of [say(common, 'denied.title'), say(nav, 'missing.title')]) await expect.soft(page.getByRole('heading', { name: heading, exact: true }), path).toHaveCount(0)
        await bank.inspect(`${code}${path === '/' ? `-${user}` : ''}`)
      })
    }
  })
