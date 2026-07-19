function findBestFuzzyMatch(scannedCode, dbCodes) {
    let bestMatch = null;
    let lowestDistance = Infinity;

    // Helper function to calculate Levenshtein distance
    function calculateLevenshteinDistance(code1, code2) {
        const len1 = code1.length;
        const len2 = code2.length;
        const matrix = [];

        // Initialize the matrix
        for (let i = 0; i <= len1; i++) {
            matrix[i] = [i];
        }
        for (let j = 0; j <= len2; j++) {
            matrix[0][j] = j;
        }

        // Fill the matrix
        for (let i = 1; i <= len1; i++) {
            for (let j = 1; j <= len2; j++) {
                const cost = code1[i - 1] === code2[j - 1] ? 0 : 1;
                matrix[i][j] = Math.min(
                    matrix[i - 1][j] + 1,    
                    matrix[i][j - 1] + 1,      // Insertion
                    matrix[i - 1][j - 1] + cost // Substitution
                );
            }
        }
        return matrix[len1][len2];
    }

    // Iterate through all database codes to find the best match
    for (const dbCode of dbCodes) {
        const distance = calculateLevenshteinDistance(scannedCode, dbCode);

        // Update the best match if this distance is lower
        if (distance < lowestDistance) {
            lowestDistance = distance;
            bestMatch = dbCode;
        }
    }

    const MAX_DISTANCE_THRESHOLD = 6;
    if (lowestDistance <= MAX_DISTANCE_THRESHOLD) {
        return bestMatch;
    } else {
        // If no match meets the threshold, try comparing only the first 30 characters
        console.log("No match found within threshold. Trying with first 30 characters...");
        const truncatedScannedCode30 = scannedCode.substring(0, 30); // Take first 30 characters of scanned code
        let bestTruncatedMatch = null;
        let lowestTruncatedDistance = Infinity;

        for (const dbCode of dbCodes) {
            const truncatedDbCode = dbCode.substring(0, 30); // Take first 30 characters of dbCode
            const truncatedDistance = calculateLevenshteinDistance(truncatedScannedCode30, truncatedDbCode);

            if (truncatedDistance < lowestTruncatedDistance) {
                lowestTruncatedDistance = truncatedDistance;
                bestTruncatedMatch = dbCode;
            }
        }

        const TRUNCATED_MAX_DISTANCE_THRESHOLD = 5; // Adjust based on your needs
        if (lowestTruncatedDistance <= TRUNCATED_MAX_DISTANCE_THRESHOLD) {
            return bestTruncatedMatch;
        } else {
            // If no match is found with 30 characters, try with the first 20 characters
            console.log("No match found within threshold. Trying with first 20 characters...");
            const truncatedScannedCode20 = scannedCode.substring(0, 20); // Take first 20 characters of scanned code

            for (const dbCode of dbCodes) {
                const truncatedDbCode = dbCode.substring(0, 20); 
                const truncatedDistance = calculateLevenshteinDistance(truncatedScannedCode20, truncatedDbCode);

                if (truncatedDistance < lowestTruncatedDistance) {
                    lowestTruncatedDistance = truncatedDistance;
                    bestTruncatedMatch = dbCode;
                }
            }

            if (lowestTruncatedDistance <= TRUNCATED_MAX_DISTANCE_THRESHOLD) {
                return bestTruncatedMatch;
            }
        }
    }

    return null;
}

module.exports = {
    findBestFuzzyMatch,
}