const { dbStockHistory } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");
const { getFieldValue } = require("../utils/helpers");

/**
 * Create stock history entry
 * @param {Object} stockData - Current stock data
 * @param {Object} previousStockData - Previous stock data (for updates)
 * @param {string} action - Action type (CREATE, UPDATE, DELETE, etc.)
 * @param {Object} user - User performing the action
 * @param {Object} changes - Object containing the changed fields
 * @param {string} reason - Optional reason for the change
 */
const createStockHistoryEntry = async (stockData, previousStockData, action, user, changes = {}, reason = '') => {
    try {
        // Determine admin/user key
        const userId = user.role === "admin" ? user._id : user.adminId;

        // Create history entry
        const historyEntry = {
            _id: uuid(),
            type: 'stock_history',
            stock_id: stockData._id,
            action: action, // CREATE, UPDATE, DELETE, ADJUSTMENT, EXPIRY_UPDATE, etc.

            // Stock snapshot at the time of change
            stock_snapshot: {
                ...stockData,
                // Remove internal CouchDB fields from snapshot
                _id: stockData._id,
                _rev: undefined // Don't store revision in history
            },

            // Previous state (for updates)
            previous_snapshot: previousStockData ? {
                ...previousStockData,
                _id: previousStockData._id,
                _rev: undefined
            } : null,

            // Changed fields details
            changes: changes,

            // User and admin info
            performedBy: {
                userId: user._id,
                username: user.username || user.name || 'Unknown User',
                role: user.role,
                email: user.email || null
            },

            // Metadata
            reason: reason,
            timestamp: new Date().toISOString(),
            createdAt: new Date().toISOString(),
            createdBy: user._id,

            // IP and session info if available
            ip_address: null, // Can be passed from request if needed
            session_id: null, // Can be passed from request if needed
        };

        // Add admin field if user is not admin
        if (user.role !== "admin") {
            historyEntry.admin = user.adminId;
        }

        // Save to database
        await dbStockHistory.put(historyEntry);

        return historyEntry;

    } catch (error) {
        logError("STOCK HISTORY - CREATE ENTRY: ", error.message);
        console.error("Failed to create stock history entry:", error);
        // Don't throw error to prevent breaking main operations
        return null;
    }
};

/**
 * Compare two stock objects and return changed fields
 */
const getStockChanges = (oldStock, newStock) => {
    const changes = {};
    const fieldsToTrack = [
        'regularStock', 'bonusStock', 'totalStock', 'currentStock', 'totalPacking',
        'stockWarning', 'purchasePrice', 'retailPrice', 'tradePrice',
        'decreaseSalePercent', 'withHoldingTax', 'batchNumber', 'expiryDate',
        'barcode', 'qrCode', 'status', 'product_id', 'distributor_id'
    ];

    fieldsToTrack.forEach(field => {
        if (oldStock[field] !== newStock[field]) {
            changes[field] = {
                old: oldStock[field],
                new: newStock[field],
                changed_at: new Date().toISOString()
            };
        }
    });

    return changes;
};

/**
 * Get stock history with filtering and pagination
 */
const getStockHistory = async (req, res) => {
    try {
        // 1. Determine user/admin key
        let key = req.user._id;
        if (req.user.role !== "admin") {
            key = req.user.adminId;
        }

        // 2. Parse query parameters
        const page = parseInt(req.query.page) || 0;
        const rows = parseInt(req.query.rows) || 10;
        const sortField = req.query.sortField || "createdAt";
        const sortOrder = req.query.sortOrder === "1" ? 1 : -1;
        const filter = req.query.filter?.toLowerCase() || "";
        const action = req.query.action?.toUpperCase() || "";
        const stockId = req.query.stockId || "";
        const startDate = req.query.startDate || "";
        const endDate = req.query.endDate || "";
        const userId = req.query.userId || "";

        // 3. Determine which view to use based on filters
        let viewName = "byAdminOrStaff";
        let queryKey = key;

        if (stockId) {
            viewName = "byUserIdAndStockId";
            queryKey = [key, stockId];
        } else if (action) {
            viewName = "byActionType";
            queryKey = [key, action];
        }

        // 4. Fetch history data
        const result = await dbStockHistory.query(`stockHistory/${viewName}`, {
            key: queryKey,
            include_docs: true,
        });

        let history = result.rows.map((row) => row.doc);

        // 5. Apply filters
        if (filter) {
            history = history.filter(item => {
                const productName = item.stock_snapshot?.product?.name?.toLowerCase() || '';
                const batchNumber = item.stock_snapshot?.batchNumber?.toLowerCase() || '';
                const distributorName = item.stock_snapshot?.distributor?.title?.toLowerCase() || '';
                const performedBy = item.performedBy?.username?.toLowerCase() || '';
                const reason = item.reason?.toLowerCase() || '';

                return productName.includes(filter) ||
                    batchNumber.includes(filter) ||
                    distributorName.includes(filter) ||
                    performedBy.includes(filter) ||
                    reason.includes(filter);
            });
        }

        // 6. Date range filter
        if (startDate || endDate) {
            history = history.filter(item => {
                const itemDate = new Date(item.createdAt);
                let matchesRange = true;

                if (startDate) {
                    matchesRange = matchesRange && itemDate >= new Date(startDate);
                }

                if (endDate) {
                    const endDateTime = new Date(endDate);
                    endDateTime.setHours(23, 59, 59, 999); // End of day
                    matchesRange = matchesRange && itemDate <= endDateTime;
                }

                return matchesRange;
            });
        }

        // 7. User filter (for admins to see specific user's actions)
        if (userId && req.user.role === "admin") {
            history = history.filter(item => item.performedBy?.userId === userId);
        }

        // 8. Action filter (if not already applied via view)
        if (action && viewName !== "byActionType") {
            history = history.filter(item => item.action === action);
        }

        // 9. Sort
        history = history.sort((a, b) => {
            const aValue = getFieldValue(a, sortField);
            const bValue = getFieldValue(b, sortField);

            // Handle date sorting specially
            if (sortField === 'createdAt' || sortField === 'timestamp') {
                const aDate = new Date(aValue);
                const bDate = new Date(bValue);
                return (aDate - bDate) * sortOrder;
            }

            // String comparison
            const aStr = (aValue || '').toString().toLowerCase();
            const bStr = (bValue || '').toString().toLowerCase();

            if (aStr < bStr) return -1 * sortOrder;
            if (aStr > bStr) return 1 * sortOrder;
            return 0;
        });

        // 10. Pagination
        const paginatedHistory = history.slice(page * rows, (page + 1) * rows);

        // 11. Response
        res.status(200).json({
            history: paginatedHistory,
            historyCount: history.length,
            filters: {
                filter,
                action,
                stockId,
                startDate,
                endDate,
                userId
            }
        });

    } catch (err) {
        logError("STOCK HISTORY CONTROLLER - GET HISTORY: ", err.message);
        console.error("Error fetching stock history:", err);
        res.status(500).json({
            message: "Error fetching stock history",
            error: err.message
        });
    }
};

/**
 * Get stock history for a specific stock item
 */
const getStockHistoryByStockId = async (req, res) => {
    try {
        let key = req.user._id;
        if (req.user.role !== "admin") {
            key = req.user.adminId;
        }

        const stockId = req.params.stockId;
        const page = parseInt(req.query.page) || 0;
        const rows = parseInt(req.query.rows) || 10;

        const result = await dbStockHistory.query("stockHistory/byUserIdAndStockId", {
            key: [key, stockId],
            include_docs: true,
        });

        let history = result.rows.map((row) => row.doc);

        // Sort by date (newest first)
        history = history.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        // Pagination
        const paginatedHistory = history.slice(page * rows, (page + 1) * rows);

        res.status(200).json({
            history: paginatedHistory,
            historyCount: history.length,
            stockId: stockId
        });

    } catch (err) {
        logError("STOCK HISTORY CONTROLLER - GET HISTORY BY STOCK ID: ", err.message);
        console.error("Error fetching stock history by stock ID:", err);
        res.status(500).json({
            message: "Error fetching stock history for this stock item",
            error: err.message
        });
    }
};

/**
 * Get history statistics/summary
 */
const getStockHistoryStats = async (req, res) => {
    try {
        let key = req.user._id;
        if (req.user.role !== "admin") {
            key = req.user.adminId;
        }

        const result = await dbStockHistory.query("stockHistory/byAdminOrStaff", {
            key: key,
            include_docs: true,
        });

        const history = result.rows.map((row) => row.doc);

        // Calculate statistics
        const stats = {
            total_entries: history.length,
            actions: {},
            recent_activity: history
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .slice(0, 10),
            top_users: {},
            date_range: {
                oldest: null,
                newest: null
            }
        };

        // Count actions
        history.forEach(entry => {
            stats.actions[entry.action] = (stats.actions[entry.action] || 0) + 1;

            // Count user actions
            const username = entry.performedBy?.username || 'Unknown';
            stats.top_users[username] = (stats.top_users[username] || 0) + 1;
        });

        // Date range
        if (history.length > 0) {
            const dates = history.map(entry => new Date(entry.createdAt)).sort();
            stats.date_range.oldest = dates[0].toISOString();
            stats.date_range.newest = dates[dates.length - 1].toISOString();
        }

        res.status(200).json(stats);

    } catch (err) {
        logError("STOCK HISTORY CONTROLLER - GET STATS: ", err.message);
        console.error("Error fetching stock history stats:", err);
        res.status(500).json({
            message: "Error fetching stock history statistics",
            error: err.message
        });
    }
};

module.exports = {
    createStockHistoryEntry,
    getStockChanges,
    getStockHistory,
    getStockHistoryByStockId,
    getStockHistoryStats
};