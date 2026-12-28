/** The complete STARTER / DEMO catalogue (see starterData.js for the disclaimers). */
const data = require("./starterData");
const { TESTS_2 } = require("./starterTests2");

module.exports = {
  SAMPLE_TYPES: data.SAMPLE_TYPES, REJECTION_REASONS: data.REJECTION_REASONS, CATEGORIES: data.CATEGORIES, TEMPLATES: data.TEMPLATES,
  TESTS: [...data.TESTS, ...TESTS_2], FASTING: data.FASTING,
};
