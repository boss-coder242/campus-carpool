/** 10% of the seat price, rounded, min ₹1. Free rides skip the fee. */
export function platformFeeRupees(price) {
  const p = Number(price) || 0;
  if (p <= 0) return 0;
  return Math.max(1, Math.round(p * 0.10));
}

export function riderNeedsFee(row) {
  if (!row || row.left_at || row.status !== "confirmed") return false;
  const price = Number(row.ride?.price) || 0;
  if (price <= 0) return false;
  return !row.fee_paid_at;
}

export function loadRazorpay() {
  if (typeof window !== "undefined" && window.Razorpay) {
    return Promise.resolve(window.Razorpay);
  }
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve(window.Razorpay);
    s.onerror = () => reject(new Error("Could not load Razorpay"));
    document.body.appendChild(s);
  });
}
