/**
 * Stock History Utility Functions
 * Helper functions for working with stock history
 */

/**
 * Format history entry for display
 * @param {Object} historyEntry - Raw history entry from database
 * @returns {Object} Formatted history entry
 */
const formatHistoryEntry = (historyEntry) => {
    if (!historyEntry) return null;

    const formatted = {
        id: historyEntry._id,
        stockId: historyEntry.stock_id,
        action: historyEntry.action,
        timestamp: historyEntry.createdAt,
        performedBy: historyEntry.performedBy,
        reason: historyEntry.reason,

        // Product and stock info
        product: {
            name: historyEntry.stock_snapshot?.product?.name || 'Unknown Product',
            formula: historyEntry.stock_snapshot?.product?.formula || '',
            category: historyEntry.stock_snapshot?.product?.category?.name || ''
        },

        distributor: {
            name: historyEntry.stock_snapshot?.distributor?.title || 'Unknown Distributor'
        },

        batch: historyEntry.stock_snapshot?.batchNumber || '',

        // Current values at time of change
        currentValues: {
            totalStock: historyEntry.stock_snapshot?.totalStock || 0,
            retailPrice: historyEntry.stock_snapshot?.retailPrice || 0,
            purchasePrice: historyEntry.stock_snapshot?.purchasePrice || 0,
            status: historyEntry.stock_snapshot?.status || 'UNKNOWN'
        },

        // Changes made
        changes: historyEntry.changes || {},

        // Previous values (if available)
        previousValues: historyEntry.previous_snapshot ? {
            totalStock: historyEntry.previous_snapshot?.totalStock || 0,
            retailPrice: historyEntry.previous_snapshot?.retailPrice || 0,
            purchasePrice: historyEntry.previous_snapshot?.purchasePrice || 0,
            status: historyEntry.previous_snapshot?.status || 'UNKNOWN'
        } : null
    };

    return formatted;
};

/**
 * Get human-readable action description
 * @param {string} action - Action type
 * @param {Object} changes - Changes object
 * @returns {string} Human-readable description
 */
const getActionDescription = (action, changes = {}) => {
    const descriptions = {
        'CREATE': 'Stock item created',
        'UPDATE': 'Stock information updated',
        'DELETE': 'Stock item deleted',
        'STOCK_ADJUSTMENT': 'Stock quantity adjusted',
        'PRICE_UPDATE': 'Pricing information updated',
        'EXPIRY_UPDATE': 'Expiry date updated',
        'BATCH_UPDATE': 'Batch information updated',
        'STATUS_CHANGE': 'Stock status changed',
        'BULK_STOCK': 'Bulk stock applied'
    };

    let description = descriptions[action] || 'Stock modified';

    // Add specific details based on changes
    if (action === 'STOCK_ADJUSTMENT' && changes.totalStock) {
        const oldStock = changes.totalStock.old || 0;
        const newStock = changes.totalStock.new || 0;
        const difference = newStock - oldStock;

        if (difference > 0) {
            description += ` (+${difference} units)`;
        } else if (difference < 0) {
            description += ` (${difference} units)`;
        }
    }

    if (action === 'STATUS_CHANGE' && changes.status) {
        description += ` (${changes.status.old} → ${changes.status.new})`;
    }

    return description;
};

/**
 * Get change summary for display
 * @param {Object} changes - Changes object
 * @returns {Array} Array of change descriptions
 */
const getChangeSummary = (changes) => {
    const summary = [];

    const fieldLabels = {
        totalStock: 'Total Stock',
        retailPrice: 'Retail Price',
        tradePrice: 'Trade Price',
        purchasePrice: 'Purchase Price',
        stockWarning: 'Stock Warning Level',
        expiryDate: 'Expiry Date',
        batchNumber: 'Batch Number',
        status: 'Status',
        decreaseSalePercent: 'Discount Percentage',
        withHoldingTax: 'Withholding Tax'
    };

    Object.keys(changes).forEach(field => {
        if (fieldLabels[field]) {
            const change = changes[field];
            const label = fieldLabels[field];

            if (field === 'expiryDate') {
                const oldDate = change.old ? new Date(change.old).toLocaleDateString() : 'Not set';
                const newDate = change.new ? new Date(change.new).toLocaleDateString() : 'Not set';
                summary.push(`${label}: ${oldDate} → ${newDate}`);
            } else {
                summary.push(`${label}: ${change.old || 'Not set'} → ${change.new || 'Not set'}`);
            }
        }
    });

    return summary;
};

/**
 * Calculate stock movement summary
 * @param {Array} historyEntries - Array of history entries
 * @returns {Object} Movement summary
 */
const calculateStockMovement = (historyEntries) => {
    const movement = {
        totalAdjustments: 0,
        stockAdded: 0,
        stockRemoved: 0,
        priceChanges: 0,
        lastUpdate: null
    };

    historyEntries.forEach(entry => {
        if (entry.action === 'STOCK_ADJUSTMENT' || entry.action === 'BULK_STOCK') {
            movement.totalAdjustments++;

            if (entry.changes && entry.changes.totalStock) {
                const difference = (entry.changes.totalStock.new || 0) - (entry.changes.totalStock.old || 0);
                if (difference > 0) {
                    movement.stockAdded += difference;
                } else if (difference < 0) {
                    movement.stockRemoved += Math.abs(difference);
                }
            }
        }

        if (entry.action === 'PRICE_UPDATE' ||
            (entry.changes && (entry.changes.retailPrice || entry.changes.tradePrice || entry.changes.purchasePrice))) {
            movement.priceChanges++;
        }

        if (!movement.lastUpdate || new Date(entry.createdAt) > new Date(movement.lastUpdate)) {
            movement.lastUpdate = entry.createdAt;
        }
    });

    return movement;
};

/**
 * Filter history entries by date range
 * @param {Array} historyEntries - Array of history entries
 * @param {string} startDate - Start date (ISO string)
 * @param {string} endDate - End date (ISO string)
 * @returns {Array} Filtered history entries
 */
const filterByDateRange = (historyEntries, startDate, endDate) => {
    if (!startDate && !endDate) return historyEntries;

    return historyEntries.filter(entry => {
        const entryDate = new Date(entry.createdAt);
        let inRange = true;

        if (startDate) {
            inRange = inRange && entryDate >= new Date(startDate);
        }

        if (endDate) {
            const endDateTime = new Date(endDate);
            endDateTime.setHours(23, 59, 59, 999);
            inRange = inRange && entryDate <= endDateTime;
        }

        return inRange;
    });
};

/**
 * Group history entries by action type
 * @param {Array} historyEntries - Array of history entries
 * @returns {Object} Grouped entries
 */
const groupByActionType = (historyEntries) => {
    const grouped = {};

    historyEntries.forEach(entry => {
        const action = entry.action || 'UNKNOWN';
        if (!grouped[action]) {
            grouped[action] = [];
        }
        grouped[action].push(entry);
    });

    return grouped;
};

/**
 * Get stock history export data
 * @param {Array} historyEntries - Array of history entries
 * @returns {Array} Export-ready data
 */
const prepareExportData = (historyEntries) => {
    return historyEntries.map(entry => ({
        'Date/Time': new Date(entry.createdAt).toLocaleString(),
        'Product': entry.stock_snapshot?.product?.name || 'Unknown',
        'Batch': entry.stock_snapshot?.batchNumber || '',
        'Action': entry.action,
        'Description': getActionDescription(entry.action, entry.changes),
        'Performed By': entry.performedBy?.username || 'Unknown',
        'Previous Stock': entry.previous_snapshot?.totalStock || 'N/A',
        'Current Stock': entry.stock_snapshot?.totalStock || 0,
        'Previous Price': entry.previous_snapshot?.retailPrice || 'N/A',
        'Current Price': entry.stock_snapshot?.retailPrice || 0,
        'Reason': entry.reason || '',
        'Status': entry.stock_snapshot?.status || 'Unknown'
    }));
};

module.exports = {
    formatHistoryEntry,
    getActionDescription,
    getChangeSummary,
    calculateStockMovement,
    filterByDateRange,
    groupByActionType,
    prepareExportData
};