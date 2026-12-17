import { useEffect } from 'react';

/**
 * The browser tab reads "BizzkuPOS - <Shop>".
 * The shop name comes from the loaded record, so it is empty until then.
 */
export function usePageTitle(shopName: string | null | undefined): void {
  useEffect(() => {
    document.title = shopName ? `BizzkuPOS - ${shopName}` : 'BizzkuPOS';
  }, [shopName]);
}
