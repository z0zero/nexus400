import { architecture } from '../src/i18n/architecture.id'
import { common } from '../src/i18n/common.id'
import { lab } from '../src/i18n/lab.id'
import { nav } from '../src/i18n/nav.id'
import { rules } from '../src/i18n/rules.id'
import { expect, test } from './support'

test('a banker finds the rule behind a message and a developer reads its code', async ({ page, bank, say, language }) => {
  await bank.open('/')
  await bank.choose(say(nav, 'rules'))
  await bank.inspect('rules')
  await page.getByRole('searchbox', { name: say(rules, 'search') }).fill('NXB1106')
  await expect(page.locator('#rule-results li').first()).toContainText('ACC-FUNDS')
  await bank.inspect('rules-found')
  await page.locator('#rule-results a').first().click()
  await expect(page.getByText('ACC-FUNDS', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: say(rules, 'example') })).toBeVisible()
  await bank.inspect('rule-banker')

  await bank.functionKey('F9')
  await expect(page.getByText(say(rules, 'engine.rpg.status'))).toBeVisible()
  await expect(page.getByText(/native\/ibmi\/qrpglesrc\//).first()).toBeVisible()
  await bank.inspect('rule-developer')
  if (bank.narrow) {
    await page.getByRole('tab', { name: say(rules, 'engine.rpg') }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab', { name: say(rules, 'engine.java') })).toBeFocused()
  }
  await expect(page.getByText(/server\/src\/main\/java\//).first()).toBeVisible()
  expect(language === 'id').toBe(bank.narrow)
})

test('a long excerpt opens, and every rule can be linked with its view', async ({ page, bank, say }) => {
  await bank.open('/rules/CTL-AUTHORITY?view=developer')
  await expect(page.getByText(say(rules, 'engine.rpg.status'))).toBeVisible()
  const more = page.getByRole('button', { name: new RegExp(say(rules, 'excerpt.all', { count: '\\d+' })) }).first()
  if (bank.narrow) {
    await more.click()
    await expect(page.getByRole('button', { name: say(rules, 'excerpt.less', { count: 32 }) })).toBeVisible()
  } else await expect(page.getByRole('region', { name: say(rules, 'engine.ts.long') })).toBeVisible()
  await page.getByRole('button', { name: say(rules, 'contract.whole') }).first().click()
  await bank.inspect('rule-whole-paragraph')
})

test('journals, refusals and experiments lead to their rule', async ({ page, bank, say }) => {
  await bank.open('/journal')
  await (bank.narrow ? page.getByRole('button', { name: /NX40018/ }) : page.getByRole('row', { name: /NX40018/ })).click()
  await bank.inspect('journal-rule')
  await page.getByRole('dialog').getByRole('link', { name: /^POST-[A-Z]{3}$/ }).click()
  await expect(page.getByRole('heading', { name: say(rules, 'why') })).toBeVisible()
  await bank.open('/lab/restart')
  await page.getByRole('link', { name: say(common, 'rule.link', { rule: 'BAT-RESTART' }) }).click()
  await expect(page.getByText('BAT-RESTART', { exact: true })).toBeVisible()
  await bank.functionKey('F12')
  await expect(page.getByRole('heading', { name: say(lab, 'restart.title') })).toBeVisible()
})

test('the architecture reads with the keyboard, as a drawing or as a way through one engine', async ({ page, bank, say }) => {
  await bank.open('/')
  await bank.choose(say(nav, 'architecture'))
  await expect(page.getByText(say(architecture, 'idea.text'))).toBeVisible()
  await bank.inspect('architecture')
  if (bank.narrow) {
    await page.getByRole('tab', { name: say(architecture, 'path.rpg') }).click()
    await expect(page.getByRole('tabpanel').getByText(say(architecture, 'part.db2.about'))).toBeVisible()
  } else {
    const diagram = page.getByRole('group', { name: say(architecture, 'diagram') })
    await diagram.getByRole('link').first().focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(page.getByText(say(architecture, 'part.screens.about'))).toBeVisible()
    await page.getByText(say(architecture, 'diagram.words')).click()
  }
  await bank.inspect('architecture-part')
  await page.getByRole('radio', { name: say(architecture, 'flow.external') }).click()
  await page.getByText(say(architecture, 'commit.second')).scrollIntoViewIfNeeded()
  await bank.inspect('architecture-transfer')
  await page.locator('a[href="#/architecture/decisions/0004"]').last().click()
  await expect(page.getByText(say(architecture, 'decision.sub', { number: '0004' }))).toBeVisible()
  await bank.inspect('decision')
})
