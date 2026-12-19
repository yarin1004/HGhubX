/**
 * 全局代理弹窗互斥门：离开 WiFi 弹窗与代理不通弹窗同一时刻只弹一个。
 * 离开 WiFi 弹窗优先（可抢占），不通弹窗被抢占时自行关闭并稍后提醒。
 */

let owner: string | null = null;

export function claimProxyPrompt(next: string, steal = false): boolean {
  if (owner && owner !== next && !steal) return false;
  owner = next;
  return true;
}

export function releaseProxyPrompt(current: string): void {
  if (owner === current) owner = null;
}

export function proxyPromptOwner(): string | null {
  return owner;
}
