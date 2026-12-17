import { supabase } from './supabase';
import { compressImage } from './images';

/** The Free plan allows this many businesses per owner. */
export const FREE_BUSINESS_LIMIT = 3;

export const businessPinKey = (businessId: string) => ['business-pin', businessId] as const;

/** Creates a branch. The database refuses a fourth business on Free. */
export async function createBusiness(name: string): Promise<string> {
  const result = await supabase.rpc('create_business', { p_name: name });
  if (result.error) throw new Error(result.error.message);
  return String(result.data);
}

/** Renames a business. The slug and its public links stay the same. */
export async function renameBusiness(businessId: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Business name is required');

  const { error } = await supabase
    .from('businesses')
    .update({ name: trimmed })
    .eq('id', businessId);
  if (error) throw new Error(error.message);
}

/**
 * Sends a logo to the public logos bucket and saves its link on the business.
 * The old file is removed so each business keeps one logo.
 */
export async function uploadBusinessLogo(file: File, businessId: string): Promise<string> {
  const picture = await compressImage(file, {
    maxEdge: 512,
    quality: 0.9,
    maxBytes: 400 * 1024,
  });
  const extension = picture.name.split('.').pop()?.toLowerCase() ?? 'webp';
  const path = `${businessId}/logo-${Date.now()}.${extension}`;

  const { error: uploadError } = await supabase.storage.from('logos').upload(path, picture, {
    cacheControl: '3600',
    upsert: false,
    contentType: picture.type,
  });
  if (uploadError) throw new Error(uploadError.message);

  await supabase.storage
    .from('logos')
    .list(businessId)
    .then(({ data }) => {
      const stale = (data ?? []).filter((entry) => entry.name !== path.split('/')[1]);
      if (stale.length > 0) {
        void supabase.storage
          .from('logos')
          .remove(stale.map((entry) => `${businessId}/${entry.name}`));
      }
    });

  const { data } = supabase.storage.from('logos').getPublicUrl(path);
  const { error } = await supabase
    .from('businesses')
    .update({ logo_url: data.publicUrl })
    .eq('id', businessId);
  if (error) throw new Error(error.message);
  return data.publicUrl;
}

/** Saves the height of the header logo in pixels. */
export async function saveBusinessLogoSize(businessId: string, size: number): Promise<void> {
  const height = Math.round(Math.min(96, Math.max(16, size)));
  const { error } = await supabase
    .from('businesses')
    .update({ logo_size: height })
    .eq('id', businessId);
  if (error) throw new Error(error.message);
}

/** Removes the business logo and puts the Bizzku wordmark back. */
export async function removeBusinessLogo(businessId: string): Promise<void> {
  const { error } = await supabase
    .from('businesses')
    .update({ logo_url: null })
    .eq('id', businessId);
  if (error) throw new Error(error.message);

  const { data } = await supabase.storage.from('logos').list(businessId);
  if (data && data.length > 0) {
    await supabase.storage
      .from('logos')
      .remove(data.map((entry) => `${businessId}/${entry.name}`));
  }
}

/** Turns SST on or off. The database adds it to every order. */
export async function saveTaxEnabled(businessId: string, enabled: boolean): Promise<void> {
  const { error } = await supabase
    .from('businesses')
    .update({ tax_enabled: enabled })
    .eq('id', businessId);
  if (error) throw new Error(error.message);
}

/**
 * Sends the static DuitNow QR image to the public payment-qr bucket and saves
 * its link on the business. The old file is removed so each shop keeps one.
 */
export async function uploadStaticQr(file: File, businessId: string): Promise<string> {
  const picture = await compressImage(file, {
    maxEdge: 1024,
    quality: 0.92,
    maxBytes: 500 * 1024,
  });
  const extension = picture.name.split('.').pop()?.toLowerCase() ?? 'webp';
  const path = `${businessId}/qr-${Date.now()}.${extension}`;

  const { error: uploadError } = await supabase.storage.from('payment-qr').upload(path, picture, {
    cacheControl: '3600',
    upsert: false,
    contentType: picture.type,
  });
  if (uploadError) throw new Error(uploadError.message);

  const fileName = path.split('/')[1];
  void supabase.storage
    .from('payment-qr')
    .list(businessId)
    .then(({ data }) => {
      const stale = (data ?? []).filter((entry) => entry.name !== fileName);
      if (stale.length > 0) {
        void supabase.storage
          .from('payment-qr')
          .remove(stale.map((entry) => `${businessId}/${entry.name}`));
      }
    });

  const { data } = supabase.storage.from('payment-qr').getPublicUrl(path);
  const { error } = await supabase
    .from('businesses')
    .update({ static_qr_url: data.publicUrl })
    .eq('id', businessId);
  if (error) throw new Error(error.message);
  return data.publicUrl;
}

/** Removes the static QR image from the business and the bucket. */
export async function removeStaticQr(businessId: string): Promise<void> {
  const { error } = await supabase
    .from('businesses')
    .update({ static_qr_url: null })
    .eq('id', businessId);
  if (error) throw new Error(error.message);

  const { data } = await supabase.storage.from('payment-qr').list(businessId);
  if (data && data.length > 0) {
    await supabase.storage
      .from('payment-qr')
      .remove(data.map((entry) => `${businessId}/${entry.name}`));
  }
}

/** True when the business has a PIN. Owners only. */
export async function fetchPinEnabled(businessId: string): Promise<boolean> {
  const result = await supabase.rpc('business_pin_enabled', {
    p_business_id: businessId,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data === true;
}

/** True when the PIN matches. A wrong PIN is a false, not an error. */
export async function verifyBusinessPin(businessId: string, pin: string): Promise<boolean> {
  const result = await supabase.rpc('verify_business_pin', {
    p_business_id: businessId,
    p_pin: pin,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data === true;
}

/**
 * Turns the PIN on or changes it. `pin` null turns it off. When a PIN already
 * exists, `currentPin` must match it.
 */
export async function setBusinessPin(
  businessId: string,
  pin: string | null,
  currentPin?: string,
): Promise<void> {
  const { error } = await supabase.rpc('set_business_pin', {
    p_business_id: businessId,
    p_pin: pin,
    p_current_pin: currentPin ?? null,
  });
  if (error) throw new Error(error.message);
}

/** Deletes a business when the name matches and the PIN, if set, is right. */
export async function deleteBusiness(
  businessId: string,
  confirmName: string,
  pin?: string,
): Promise<void> {
  const { error } = await supabase.rpc('delete_business', {
    p_business_id: businessId,
    p_confirm_name: confirmName,
    p_pin: pin ?? null,
  });
  if (error) throw new Error(error.message);
}
