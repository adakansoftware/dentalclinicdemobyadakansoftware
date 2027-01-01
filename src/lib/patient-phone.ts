export function normalizePatientPhone(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits.replace(/^(?:0090|90|0)?(5\d{9})$/, "90$1");
}

export function phoneLookupVariants(value: string) {
  const phone = normalizePatientPhone(value);
  if (!/^905\d{9}$/.test(phone)) return [phone];
  const national = phone.slice(2);
  return [phone, national, "0" + national, "00" + phone];
}
