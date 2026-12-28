export const calculateItemPrice = (item) => {
  if (!item) return 0;

  // Ensure all values are numbers
  const packing = Number(item?.product_packing || 1);
  const retailPrice = Number(item?.retailPrice || 0);

  if (item.unitType === "subUnit") {
    const subUnitPrice = retailPrice / packing;
    const quantity = Number(item.quantity || 0);
    return Math.round(subUnitPrice * quantity);
  } else {
    const quantity = Number(item.quantity || 0);
    return Math.round(retailPrice * quantity);
  }
};

export const calculateTotalPrice = (cartItems) => {
  if (!cartItems?.length) return 0;

  const total = cartItems.reduce((sum, item) => {
    const itemTotal = calculateItemPrice(item);
    return Number(sum) + Number(itemTotal);
  }, 0);

  return Math.round(total);
};