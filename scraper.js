// Import the axios library
const axios = require('axios');
// Import the cheerio library
const cheerio = require('cheerio');
// Import the 'fs' (File System) module to write files
const fs = require('fs');
// Import the 'path' module to help with file paths
const path = require('path');
// Import Playwright as a fallback for 403/503 blocks
const { chromium } = require('playwright');

// --- URL for Alpharetta Park (Blue Sombrero) ---
const alpharettaUrl = 'https://leagues.bluesombrero.com/Default.aspx?tabid=1508807&mid=1621009&templateid=0&ctl=viewallfieldstatus';

// --- URL for Ocee Park ---
const oceeParkUrl = 'https://www.oceepark.com/';

// Helper: try fast axios request first, fall back to Playwright if blocked
async function fetchHtmlWithFallback(url) {
    try {
        const response = await axios.get(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
            },
            timeout: 15000
        });
        return response.data;
    } catch (error) {
        const status = error.response?.status;
        if (status !== 403 && status !== 503) {
            throw error;
        }
        console.log(`Axios returned ${status} for ${url}. Falling back to Playwright...`);
    }

    let browser;
    try {
        browser = await chromium.launch({ headless: true });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            locale: 'en-US',
        });
        const page = await context.newPage();
        await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
        return await page.content();
    } finally {
        if (browser) {
            await browser.close();
        }
    }
}

// Helper function to determine status from Blue Sombrero class string
function determineBlueSombreroStatus(classString) {
    const cleanedClasses = classString.replace(/\s+/g, ' ').trim();
    if (cleanedClasses.includes('fs-open') || cleanedClasses.includes('fs-dt-open')) {
        return 'Open';
    } else if (cleanedClasses.includes('fs-close') || cleanedClasses.includes('fs-dt-close')) {
        return 'Closed';
    }
    return 'Unknown';
}

// Helper function to determine status from Ocee Park status text
function determineOceeStatus(statusText) {
    const lowerText = statusText.toLowerCase();
    if (lowerText.includes('open')) {
        return 'Open';
    } else if (lowerText.includes('closed') || lowerText.includes('close')) {
        return 'Closed';
    }
    return 'Unknown';
}

// --- FUNCTION: Scrape Alpharetta Park (Blue Sombrero) Data ---
async function scrapeAlpharettaData() {
    console.log(`Fetching Alpharetta data from: ${alpharettaUrl}`);
    const response = await axios.get(alpharettaUrl);
    const html = response.data;
    console.log('Successfully fetched Alpharetta HTML!');
    const $ = cheerio.load(html);

    const parks = [];
    const parkBlocksSelector = 'div.fs-right > div.fs-item';

    $(parkBlocksSelector).each((index, parkElement) => {
        const parkName = $(parkElement).find('h3.fs-name').text().trim();
        const parkAddress = $(parkElement).find('p.fs-address').text().trim();
        const parkStatusClass = $(parkElement).attr('class');
        const overallParkStatus = determineBlueSombreroStatus(parkStatusClass);

        const parkData = {
            name: parkName,
            address: parkAddress,
            source: "Alpharetta Youth Baseball (Blue Sombrero)",
            overallStatus: overallParkStatus,
            fields: []
        };

        const individualFieldSelector = 'div.fs-detail > div[class*="fs-dt-"]';
        $(parkElement).find(individualFieldSelector).each((fieldIndex, fieldElement) => {
            const fieldName = $(fieldElement).find('h4.fs-dt-head').text().trim();
            const fieldStatusClass = $(fieldElement).attr('class');
            const individualFieldStatus = determineBlueSombreroStatus(fieldStatusClass);
            const fieldUpdateTime = $(fieldElement).find('p.fs-dt-time').text().trim();
            const fieldMessage = $(fieldElement).find('p.fs-dt-message').text().trim();

            const fieldData = {
                name: fieldName,
                status: individualFieldStatus,
                updateTime: fieldUpdateTime
            };
            if (fieldMessage) {
                fieldData.message = fieldMessage;
            }
            parkData.fields.push(fieldData);
        });
        parks.push(parkData);
    });
    console.log(`Found ${parks.length} park(s) from Alpharetta source.`);
    return parks;
}

// --- FUNCTION: Scrape Ocee Park Data ---
async function scrapeOceeParkData() {
    console.log(`Fetching Ocee Park data from: ${oceeParkUrl}`);
    const html = await fetchHtmlWithFallback(oceeParkUrl);
    console.log('Successfully fetched Ocee Park HTML!');
    const $ = cheerio.load(html);

    // Match the new main-page "FIELD STATUS" heading (case-insensitive)
    const statusHeading = $('h2').filter((_, el) => {
        return $(el).text().trim().toUpperCase() === 'FIELD STATUS';
    }).last();

    if (statusHeading.length === 0) {
        console.log('Field Status section not found on Ocee Park page.');
        return [];
    }

    let statusMessage = statusHeading.next().text().trim();
    if (!statusMessage) {
        statusMessage = statusHeading.parent().text().replace(/field status/i, '').trim();
    }

    if (!statusMessage) {
        console.log('No status message found in Field Status section.');
        return [];
    }

    console.log(`Ocee Park status message: "${statusMessage}"`);

    const overallStatus = determineOceeStatus(statusMessage);

    const oceeParkData = {
        name: "Ocee Park",
        address: "10900 Buice Rd, Johns Creek, GA 30022",
        source: "OceePark.com",
        overallStatus: overallStatus,
        fields: [
            {
                name: "Ocee Park - All Fields",
                status: overallStatus,
                message: statusMessage,
                updateTime: new Date().toLocaleString()
            }
        ]
    };

    console.log(`Found Ocee Park with status: ${overallStatus}`);
    return [oceeParkData];
}

// --- Main Function to Fetch All Data and Save ---
async function fetchAllDataAndSave() {
    try {
        console.log("Starting data scrape for all sources...");
        const alpharettaParks = await scrapeAlpharettaData();
        const oceeParkDataArray = await scrapeOceeParkData();

        const allParksData = [...alpharettaParks, ...oceeParkDataArray];

        if (allParksData.length === 0) {
            console.log("No data scraped from any source.");
            return;
        }

        const jsonData = JSON.stringify(allParksData, null, 2);
        const outputPath = path.join(__dirname, 'field_statuses.json');
        fs.writeFileSync(outputPath, jsonData);
        console.log(`\nData successfully scraped from all sources and saved to: ${outputPath}`);

    } catch (error) {
        console.error('Error during main fetching or saving process:', error.message);
        if (error.response) {
            console.error('Error Response Status:', error.response.status);
            console.error('Error Response Headers:', error.response.headers);
        } else if (error.request) {
            console.error('Error Request Data:', error.request);
        } else {
            console.error('Error Details:', error);
        }
    }
}

// Call the main function
fetchAllDataAndSave();
