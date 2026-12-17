import { expect, test } from '@playwright/test';
import { createOwner } from './helpers';

/**
 * The money path: sign up, add a dish, sell it for cash, and see it in the
 * kitchen. Each run uses a new business, so the local data stays clean.
 */
test('owner sells a dish for cash and the kitchen sees the order', async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e-${stamp}@example.com`;
  const password = 'e2e-password-123';
  const dish = `Nasi Lemak ${stamp}`;

  await createOwner(email, password, `Warung E2E ${stamp}`);

  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app\/pos/);

  // Menu: one category, one dish.
  await page.getByRole('link', { name: 'Menu' }).click();
  await page.getByLabel('Categories').fill('Makanan');
  await page.getByRole('button', { name: 'Add category' }).click();
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByLabel('Item name').fill(dish);
  await page.getByLabel('Price (RM)').fill('5.50');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(dish, { exact: true })).toBeVisible();

  // Cashier: add the dish and take cash.
  await page.getByRole('link', { name: 'Cashier' }).click();
  await page.getByRole('button', { name: new RegExp(dish) }).click();
  // The add-ons pop-up opens for every dish, even with no add-ons.
  await page.getByRole('button', { name: 'Add to order' }).click();
  await expect(page.getByText('RM 5.50').first()).toBeVisible();
  await page.getByRole('button', { name: 'Cash paid and send' }).click();
  await expect(page.getByText('Order sent to the kitchen.')).toBeVisible();

  // Kitchen: the paid order is on the board.
  await page.getByRole('link', { name: 'Kitchen' }).click();
  await expect(page.getByText(dish)).toBeVisible();
});

test('an unknown order link shows a clear message', async ({ page }) => {
  await page.goto('/o/00000000000000000000000000000000');
  await expect(
    page.getByText('This link does not match any order. Check the link or ask the counter.'),
  ).toBeVisible();
});

test('an unknown table QR says the table is closed', async ({ page }) => {
  await page.goto('/t/00000000000000000000000000000000');
  await expect(page.getByText('This QR code is not taking orders. Ask the staff.')).toBeVisible();
});
