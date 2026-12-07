import { useEffect, useState } from 'react';
import { loadVoucherShopSettings } from '../lib/voucherShopSettings';
import { defaultVoucherShopContent } from '../utils/voucherShopContent';

export function useVoucherShopContent() {
  const [shop, setShop] = useState(defaultVoucherShopContent);

  useEffect(() => {
    let current = true;
    void loadVoucherShopSettings()
      .then(({ content }) => { if (current) setShop(content); })
      .catch(() => { /* Keep the default copy if public settings are unavailable. */ });
    return () => { current = false; };
  }, []);

  return shop;
}
