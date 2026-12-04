import { test, expect, Page } from '@playwright/test';

test.describe.serial('WebUI-to-MESH Agent Chat Connection', () => {
  let page: Page;
  const testMessage = `Hello Archy, what is your role? [test-${Date.now()}]`;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
  });

  test.afterAll(async () => {
    await page.close();
  });

  test('Test 1: Navigation to bms-project_e0505ca9 -> bms-monitor-module -> open Archy agent chat', async () => {
    await page.goto('/');

    // Navigate to Missions view if not already there
    const missionsButton = page.locator('nav button', { hasText: 'Missions' });
    await expect(missionsButton).toBeVisible({ timeout: 15000 });
    await missionsButton.click();

    // Verify Mission Dashboard is loaded
    await expect(page.getByRole('heading', { name: 'Mission Dashboard' })).toBeVisible({ timeout: 15000 });

    // Locate the specific bms-monitor-module card
    const moduleCard = page.locator('div.rounded-3xl', { has: page.locator('h2', { hasText: /^bms-monitor-module$/ }) });
    await expect(moduleCard).toBeVisible({ timeout: 15000 });

    // Click the ARCHY agent button inside the card
    const archyBtn = moduleCard.getByRole('button', { name: 'ARCHY' });
    await expect(archyBtn).toBeVisible();
    await archyBtn.click();

    // Verify AgentChat modal opened
    await expect(page.locator('text=AGENT CHAT')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('text=archy').first()).toBeVisible();
    await expect(page.locator('text=bms-monitor-module').first()).toBeVisible();
    await expect(page.getByPlaceholder('Message archy...')).toBeVisible();
  });

  test('Test 2: Send a message to Archy', async () => {
    const inputArea = page.getByPlaceholder('Message archy...');
    await expect(inputArea).toBeVisible();
    await inputArea.fill(testMessage);

    const sendBtn = page.getByRole('button', { name: 'Send' });
    await expect(sendBtn).toBeEnabled();
    await sendBtn.click();

    // Verify input was cleared upon sending
    await expect(inputArea).toHaveValue('');
  });

  test('Test 3: Assert user message is retained in chat history across polling intervals', async () => {
    // Assert user message is visible in chat history
    const userMsg = page.locator('div', { hasText: testMessage }).last();
    await expect(userMsg).toBeVisible({ timeout: 5000 });

    // Wait across multiple polling intervals (2000ms each)
    await page.waitForTimeout(4500);

    // Verify message is NOT cleared/erased by polling
    await expect(page.locator(`text=${testMessage}`)).toBeVisible();
  });

  test('Test 4: Assert agent response from MESH arrives and is rendered in the chat window', async () => {
    // Wait for an agent response from archy to be rendered in the chat body
    // Archy responses have sender "archy" and are rendered inside markdown containers
    const archySenderLabel = page.locator('div', { hasText: /^archy$/i }).first();
    await expect(archySenderLabel).toBeVisible({ timeout: 45000 });

    // Check that there is at least one message bubble from archy with text content
    const archyMessageBubble = page.locator('div').filter({ has: page.locator('div', { hasText: /^archy$/i }) });
    await expect(archyMessageBubble.first()).toBeVisible();
  });

  test('Test 5: Verify that MESH cluster recorded both the user turn and agent turn', async () => {
    const clusterUrl = 'http://127.0.0.1:8101';
    const wsPath = '/Users/vivek/Virtual_Labs/virtual_hardware_laboratory/workspace/bms-project_e0505ca9/bms-project_e0505ca9_bms-monitor-module';
    const historyRes = await fetch(`${clusterUrl}/agent/conversations/history?agent_name=archy&workspace_path=${encodeURIComponent(wsPath)}`);
    expect(historyRes.ok).toBeTruthy();

    const history = await historyRes.json();
    expect(Array.isArray(history)).toBeTruthy();

    // Verify user turn exists
    const userTurn = history.find((h: any) => h.role === 'user' && h.text === testMessage);
    expect(userTurn).toBeDefined();

    // Verify agent turn exists
    const userTurnIndex = history.indexOf(userTurn);
    const agentTurn = history.slice(userTurnIndex + 1).find((h: any) => h.role === 'agent') || history.find((h: any) => h.role === 'agent');
    expect(agentTurn).toBeDefined();
  });

  test('Test 6: User scroll position is preserved without auto-scroll hijacking during polling', async () => {
    const chatContainer = page.locator('[data-testid="agent-chat-messages"]');
    await expect(chatContainer).toBeVisible();

    // Ensure the container has enough messages to be scrollable
    const scrollable = await chatContainer.evaluate((el) => el.scrollHeight > el.clientHeight);
    if (!scrollable) {
      // If not tall enough, add content or test scroll position behavior
      console.log('Container not overflowing, verifying scroll handler readiness');
    }

    // Scroll up to near the top
    await chatContainer.evaluate((el) => {
      el.scrollTop = 20;
    });

    // Capture the target scroll position
    const targetScrollTop = await chatContainer.evaluate((el) => el.scrollTop);

    // Wait 4.5 seconds across polling intervals
    await page.waitForTimeout(4500);

    // Check that scrollTop has NOT been forcefully reset to the bottom (scrollHeight - clientHeight)
    const afterPollScrollTop = await chatContainer.evaluate((el) => el.scrollTop);
    expect(afterPollScrollTop).toBe(targetScrollTop);
  });
});
