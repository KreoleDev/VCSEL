// This file is required by the index.html file and will
// be executed in the renderer process for that window.
// All of the Node.js APIs are available in this process.
const {electron} = require('electron');
const { ipcRenderer } =require('electron');


var FormData = require('form-data');

// VCSEL camera defaults; operators change them on this computer by double-clicking
// the login, product or TLA screen (stored in localStorage under VCSEL_SETTINGS_KEY).
var VCSEL_SETTINGS_KEY = 'vcselLocalCameraSettings';
// Automatic "Test Another Vcsel" (not on manual TLAs), driven by the VCSEL's light in the camera:
// after a finished test, the light going out means the VCSEL was taken out (camera banner is cleared,
// the button stays); the light coming back means the next VCSEL is in (the button is pressed, which
// starts its calibration). VCSEL_SPOT_READINGS consecutive camera readings (about 120 ms apart) must
// agree, so a single noisy frame can't trigger it.
var VCSEL_SPOT_READINGS = 3;
var VCSEL_DEFAULT_SETTINGS = {
    lot_number: '000000',
    brightness_min: 159,
    brightness_max: 220,
    area_min: 599,
    area_max: 4500
};


/*
var serialPort = require('serialport');


//List serial ports
serialPort.list(function(err, ports) {
    console.log(ports);
});
*/

window.addEventListener('load', function() {
    
    window.app = new Vue({
        router,
        store,
        electron,
        data: {
            counter: 0,
            displayImg: '',
            showDisplayImg: false,
            auto: true,
            showError: false,
            errorMessage: '',
            showErrorPrompt: false,
            errorPromptMessage: '',
            instructions: '',
            showStateIndicator: false,
            stateIndicatorMessage: '',
            tests: [],
            scanner: '',
            passFailVisible: false,
            passFailState: 3,
            retryVisible: false,
            nextTestVisible: false,
            testIndex: 0,
            showResultText: false,
            resultText: '',
            resultState: 'fail',
            unitSerialNumber: '',
            testerName: '',
            startTime: 0,
            dbTestID: 0,
            allowBack: true,
            isAuthenticated: false,
            currentUser: '',
            currentUserId: '',
            vcselCamera: null,
            vcselCameraStatus: 'Camera idle',
            vcselCameraBrightness: 0,
            vcselCameraArea: 0,
            vcselCameraReady: false,
            vcselSerialNumber: '',       // serial shown under the camera (from the test result)
            vcselLotNumber: '',          // lot of that serial (from the DB if tested before, else the local lot)
            vcselLotNote: '',            // shown beside the lot: 'looking up', 'new serial', 'server unavailable'
            vcselLotNumberError: '',
            // Local camera settings, kept on this computer (survive closing the app and logging out).
            // Change them by double-clicking the login, product or TLA screen.
            // lot_number is used only for serials that have no lot in the DB yet.
            vcselSettings: {
                lot_number: VCSEL_DEFAULT_SETTINGS.lot_number,
                brightness_min: VCSEL_DEFAULT_SETTINGS.brightness_min,
                brightness_max: VCSEL_DEFAULT_SETTINGS.brightness_max,
                area_min: VCSEL_DEFAULT_SETTINGS.area_min,
                area_max: VCSEL_DEFAULT_SETTINGS.area_max
            },
            vcselSettingsDialog: {
                visible: false,
                lot_number: '',
                brightness_min: '',
                brightness_max: '',
                area_min: '',
                area_max: '',
                error: ''
            },
            vcselAutoNext: { phase: 'idle', count: 0 },   // idle -> waitRemove -> waitInsert -> started
            vcselCameraSavedMessage: '',
            vcselCameraSavedMessageTimer: null,
            vcselCameraNotSavedMessage: ''   // red banner; stays until the next test or a successful save
        },
        mounted: function() {
            var self = this;
            try {
                self.scanner = new scanner6100();
            } catch (err) {
                console.warn('6100 scanner disabled:', err);
                self.scanner = null;
            }
            self.rs232Device = new rs232Device();
            self.genericUSBDevice = new genericUSBDevice();
            self.isAuthenticated = localStorage.getItem('pertechAuthenticated') === '1' || sessionStorage.getItem('pertechAuthenticated') === '1';
            self.currentUser = localStorage.getItem('pertechUsername') || sessionStorage.getItem('pertechUsername') || '';
            self.currentUserId = localStorage.getItem('pertechUserId') || sessionStorage.getItem('pertechUserId') || '';

            ipcRenderer.on('navigate', (e, routePath) => {
                router.push(routePath)
            });

            self.loadVcselCameraSettings();
            document.addEventListener('dblclick', function(event) {
                // Double-click anywhere on the login, product or TLA screen opens the local camera settings
                var path = self.$route ? self.$route.path : '';
                if(['/login', '/', '/select-tla'].indexOf(path) < 0 || self.vcselSettingsDialog.visible) {
                    return;
                }
                if(event.target && event.target.closest && event.target.closest('#vcselSettingsDialog')) {
                    return;
                }
                self.openVcselSettingsDialog();
            });

            // Manual TLAs: the test script's "Test Another Vcsel" leaves for the TLA list. Instead keep the
            // operator on this page: clear the camera banner and run the current test again for the next VCSEL
            // (camera stays live). Capture phase, so the script's own onclick never runs.
            document.addEventListener('click', function(event) {
                var button = event.target && event.target.closest ? event.target.closest('button') : null;
                if(!button || self.vcselAcquiredMode() !== 'Manual' || !self.$route || self.$route.path !== '/select-mode') {
                    return;
                }
                if((button.innerText || '').trim().toLowerCase().indexOf('test another vcsel') < 0) {
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
                self.retryTest();
            }, true);

            // Manual TLAs: Enter presses "Test Another Vcsel" once the test is done
            document.addEventListener('keydown', function(event) {
                if(event.key !== 'Enter' || event.repeat || self.vcselSettingsDialog.visible || self.vcselAcquiredMode() !== 'Manual') {
                    return;
                }
                var button = self.autoNextVcselButton();
                if(!button) {
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
                button.click();
            }, true);

            document.addEventListener('click', function(event) {
                var clickedText = event.target && event.target.innerText ? event.target.innerText.trim().toLowerCase() : '';
                if(clickedText.indexOf('test another vcsel') >= 0) {
                    setTimeout(function() {
                        self.armVcselCamera();
                    }, 100);
                }
            });

            //Load from config
            var savedDataServiceURL = localStorage.getItem("cfgDataServiceURL");
            if (
                savedDataServiceURL === null ||
                (typeof CFG_LEGACY_DATA_SERVICE_URLS !== 'undefined' && CFG_LEGACY_DATA_SERVICE_URLS.indexOf(savedDataServiceURL) >= 0)
            ) {
                localStorage.setItem("cfgDataServiceURL", CFG_DATA_SERVICE_URL);
            } else {
                CFG_DATA_SERVICE_URL = savedDataServiceURL;
            }
        },
        watch: {
            resultText: function(value) {
                this.showVcselSerial(value);
                this.captureVcselCameraResult(value);
            },
            showResultText: function(value) {
                if(value) {
                    this.captureVcselCameraResult(this.resultText);
                }
            }
        },
        methods: {
            //------------------------------------------------------------------------------------------------------
            logout: function() {
                localStorage.removeItem('pertechAuthenticated');
                localStorage.removeItem('pertechUsername');
                localStorage.removeItem('pertechDisplayName');
                localStorage.removeItem('pertechUserId');
                sessionStorage.removeItem('pertechAuthenticated');
                sessionStorage.removeItem('pertechUsername');
                sessionStorage.removeItem('pertechDisplayName');
                sessionStorage.removeItem('pertechUserId');
                this.isAuthenticated = false;
                this.currentUser = '';
                this.currentUserId = '';
                this.clearVcselCameraSavedMessage();
                if(this.vcselCamera) {
                    this.vcselCamera.resetSavedSerial();
                    this.vcselCamera.disarm();
                }
                this.tests = [];
                this.testerName = '';
                this.showError = false;
                this.showErrorPrompt = false;
                this.showStateIndicator = false;
                this.passFailVisible = false;
                this.retryVisible = false;
                this.nextTestVisible = false;
                this.$router.push('/login');
            },
            //------------------------------------------------------------------------------------------------------
            //------------------------------------------------------------------------------------------------------
            failTest: function() {
                window.app.passFailVisible = false;
                window.app.retryVisible = true;
            },
            //------------------------------------------------------------------------------------------------------
            passTest: function() {
                window.app.passFailVisible = false;
                this.captureVcselCameraResult(window.app.resultText);
                window.app.tests[window.app.testIndex].passed_test = 'true';
                if(window.app.testIndex + 1 < window.app.tests.length) {
                    window.app.tests[window.app.testIndex].is_current = "0";
                    window.app.testIndex++;
                    window.app.tests[window.app.testIndex].is_current = "1";

                    if(window.app.auto) {
                        this.retryTest();
                    } else {
                        window.app.nextTestVisible = true;
                    }
                }
            },
            //------------------------------------------------------------------------------------------------------
            userFailTest: function() {
                window.app.passFailVisible = false;
                this.passFailState = 0;
            },
            //------------------------------------------------------------------------------------------------------
            userPassTest: function() {
                window.app.passFailVisible = false;
                this.passFailState = 1;
            },
            //------------------------------------------------------------------------------------------------------
            retryTest: function() {
                if(!this.requireVcselLotNumber()) {
                    return;
                }
                window.app.showResultText = false;
                window.app.showDisplayImg = false;
                window.app.showError = false;
                window.app.showErrorPrompt = false;
                window.app.showStateIndicator = false;
                window.app.passFailVisible = false;
                window.app.retryVisible = false;
                window.app.nextTestVisible = false;
                document.getElementById("altInstructions").innerHTML = '';

                window.app.instructions = window.app.tests[window.app.testIndex].instructions;
                this.armVcselCamera();
                setTimeout(() => {
                    runTest(window.app.tests[window.app.testIndex].test_id);
                }, 100);
            },
            //------------------------------------------------------------------------------------------------------
            initVcselCamera: function(videoElement, overlayCanvas) {
                var self = this;

                if(!window.VcselCameraAnalyzer || !videoElement || !overlayCanvas) {
                    return;
                }

                overlayCanvas.width = 640;
                overlayCanvas.height = 480;

                if(!self.vcselCamera) {
                    self.vcselCamera = new VcselCameraAnalyzer({
                        onStatus: function(status) {
                            self.vcselCameraStatus = status;
                        },
                        onSaved: function(serial, logFilePath, passed) {
                            if(passed === false) {
                                // Saved anyway, but the camera test failed: keep a red banner up
                                self.vcselCameraNotSavedMessage = 'Camera testing FAILED for serial ' + serial + ': brightness/area out of range';
                                return;
                            }
                            self.vcselCameraNotSavedMessage = '';
                            self.setVcselCameraSavedMessage('Camera results saved for serial ' + serial);
                        },
                        onNotSaved: function(serial, message) {
                            self.vcselCameraNotSavedMessage = message;
                        },
                        onMeasurement: function(measurement) {
                            self.vcselCameraBrightness = measurement.brightness;
                            self.vcselCameraArea = measurement.area;
                            self.vcselCameraReady = measurement.ready;
                            if(measurement.ready && self.showResultText) {
                                self.captureVcselCameraResult(self.resultText);
                            }
                            self.syncAutoNextVcsel(measurement);
                        },
                        onSaveMeasurement: function(measurement) {
                            self.saveCameraTestingMeasurement(measurement);
                        },
                        resolveLotNumber: function(serial) {
                            return self.resolveVcselLotNumber(serial);
                        },
                        getAcquired: function() {
                            return self.vcselAcquiredMode();
                        }
                    });
                }

                self.vcselCamera.setLimits(self.vcselSettings);
                self.loadVcselCameraSettings();
                self.vcselCamera.setElements(videoElement, overlayCanvas);
                self.vcselCamera.start().catch(function(err) {
                    console.warn('VCSEL camera failed to start:', err);
                });
            },
            //------------------------------------------------------------------------------------------------------
            resetVcselCameraDisplay: function() {
                // Clear anything left from the previous run (banner, serial, lot) and reload server settings
                this.clearVcselCameraSavedMessage();
                this.vcselSerialNumber = '';
                this.vcselLotNumber = '';
                this.vcselLotNote = '';
                this.loadVcselCameraSettings();
            },
            //------------------------------------------------------------------------------------------------------
            armVcselCamera: function() {
                // New test (Start, Next, Retry, Test Another Vcsel)
                this.resetVcselCameraDisplay();
                if(this.vcselCamera) {
                    this.vcselCamera.arm();
                }
            },
            //------------------------------------------------------------------------------------------------------
            isVcselLotNumberValid: function() {
                return true;
            },
            //------------------------------------------------------------------------------------------------------
            requireVcselLotNumber: function() {
                this.vcselLotNumberError = '';
                return true;
            },
            //------------------------------------------------------------------------------------------------------
            normalizeVcselCameraSettings: function(settings) {
                var merged = Object.assign({}, VCSEL_DEFAULT_SETTINGS, settings || {});
                ['brightness_min', 'brightness_max', 'area_min', 'area_max'].forEach(function(key) {
                    var value = Number(merged[key]);
                    merged[key] = isFinite(value) ? value : VCSEL_DEFAULT_SETTINGS[key];
                });
                merged.lot_number = String(merged.lot_number || '').trim() || VCSEL_DEFAULT_SETTINGS.lot_number;
                return {
                    lot_number: merged.lot_number,
                    brightness_min: merged.brightness_min,
                    brightness_max: merged.brightness_max,
                    area_min: merged.area_min,
                    area_max: merged.area_max
                };
            },
            //------------------------------------------------------------------------------------------------------
            applyVcselCameraSettings: function(settings) {
                this.vcselSettings = this.normalizeVcselCameraSettings(settings);
                if(this.vcselCamera) {
                    this.vcselCamera.setLimits(this.vcselSettings);
                }
            },
            //------------------------------------------------------------------------------------------------------
            // Settings live only on this computer (localStorage); defaults come from the code.
            loadVcselCameraSettings: function() {
                var saved = null;
                try {
                    saved = JSON.parse(localStorage.getItem(VCSEL_SETTINGS_KEY) || 'null');
                } catch (err) {
                    console.warn('Ignoring bad saved VCSEL settings:', err);
                }
                this.applyVcselCameraSettings(saved);
                return this.vcselSettings;
            },
            //------------------------------------------------------------------------------------------------------
            openVcselSettingsDialog: function() {
                var current = this.loadVcselCameraSettings();
                this.vcselSettingsDialog = {
                    visible: true,
                    lot_number: current.lot_number,
                    brightness_min: current.brightness_min,
                    brightness_max: current.brightness_max,
                    area_min: current.area_min,
                    area_max: current.area_max,
                    error: ''
                };
                setTimeout(function() {
                    var input = document.getElementById('vcselSettingsLot');
                    if(input) {
                        input.focus();
                        input.select();
                    }
                }, 50);
            },
            //------------------------------------------------------------------------------------------------------
            saveVcselSettingsDialog: function() {
                var d = this.vcselSettingsDialog;
                var lot = String(d.lot_number || '').trim();
                var nums = {};
                var bad = ['brightness_min', 'brightness_max', 'area_min', 'area_max'].filter(function(key) {
                    var text = String(d[key]).trim();
                    nums[key] = Number(text);
                    return text === '' || !isFinite(nums[key]) || nums[key] < 0;
                });

                if(!lot) {
                    d.error = 'Enter a lot number.';
                } else if(lot.length > 50) {
                    d.error = 'Lot number must be 50 characters or less.';
                } else if(bad.length) {
                    d.error = 'Brightness and area must be numbers 0 or higher.';
                } else if(nums.brightness_min > nums.brightness_max) {
                    d.error = 'Brightness min must not be more than max.';
                } else if(nums.brightness_max > 255) {
                    d.error = 'Brightness max must be 255 or less.';
                } else if(nums.area_min > nums.area_max) {
                    d.error = 'Area min must not be more than max.';
                } else {
                    d.error = '';
                }
                if(d.error) {
                    return;
                }

                var settings = this.normalizeVcselCameraSettings(Object.assign({ lot_number: lot }, nums));
                localStorage.setItem(VCSEL_SETTINGS_KEY, JSON.stringify(settings));
                this.applyVcselCameraSettings(settings);
                this.closeVcselSettingsDialog();
            },
            //------------------------------------------------------------------------------------------------------
            resetVcselSettingsDialog: function() {
                Object.assign(this.vcselSettingsDialog, VCSEL_DEFAULT_SETTINGS, { error: '' });
            },
            //------------------------------------------------------------------------------------------------------
            closeVcselSettingsDialog: function() {
                this.vcselSettingsDialog.visible = false;
                this.vcselSettingsDialog.error = '';
            },
            //------------------------------------------------------------------------------------------------------
            // Show the serial from the test result and its lot under the camera, even if the
            // camera values end up out of range and nothing is saved.
            showVcselSerial: function(resultText) {
                var self = this;
                var match = /Serial\s*#?\s*(\d{5,})/i.exec(resultText || '');
                if(!match || match[1] === self.vcselSerialNumber) {
                    return;
                }

                var serial = match[1];
                self.vcselSerialNumber = serial;
                self.vcselLotNumber = '';
                self.vcselLotNote = 'looking up';
                var connectionInst = new serverRequest(CFG_DATA_SERVICE_URL);
                connectionInst.postToServer({
                    mode: 'getLotForSerial',
                    serial_number: serial
                }, 'camera-testing/').then(function(response) {
                    if(self.vcselSerialNumber !== serial || self.vcselLotNumber) {
                        return;
                    }
                    var dbLot = self.dbLotFromResponse(response);
                    if(dbLot) {
                        self.useVcselLotNumber(dbLot);
                    } else {
                        self.vcselLotNumber = self.vcselSettings.lot_number;
                        self.vcselLotNote = response && response.success ? 'new serial' : 'server unavailable';
                    }
                }, function() {
                    if(self.vcselSerialNumber === serial && !self.vcselLotNumber) {
                        self.vcselLotNumber = self.vcselSettings.lot_number;
                        self.vcselLotNote = 'server unavailable';
                    }
                });
            },
            //------------------------------------------------------------------------------------------------------
            // Lot for a captured serial: the lot already in the DB for that serial (it can be a retest),
            // otherwise the local lot from this computer's settings.
            resolveVcselLotNumber: function(serial) {
                var self = this;
                self.vcselSerialNumber = serial;
                var connectionInst = new serverRequest(CFG_DATA_SERVICE_URL);

                return connectionInst.postToServer({
                    mode: 'getLotForSerial',
                    serial_number: serial
                }, 'camera-testing/').then(function(response) {
                    var dbLot = self.dbLotFromResponse(response);
                    if(dbLot) {
                        return self.useVcselLotNumber(dbLot);
                    }
                    return self.useLocalVcselLotNumber(response && response.success ? 'new serial' : 'server unavailable');
                }, function() {
                    return self.useLocalVcselLotNumber('server unavailable');
                });
            },
            //------------------------------------------------------------------------------------------------------
            // Only a lot the server found for this serial counts (found=true); anything else means "use the local lot".
            dbLotFromResponse: function(response) {
                if(response && response.success && response.found !== false && response.lot_number) {
                    return String(response.lot_number).trim();
                }
                return '';
            },
            //------------------------------------------------------------------------------------------------------
            findTestAnotherVcselButton: function() {
                var buttons = document.querySelectorAll('#testWindow button');
                for(var i = 0; i < buttons.length; i++) {
                    var text = (buttons[i].innerText || '').trim().toLowerCase();
                    if(text.indexOf('test another vcsel') >= 0 && buttons[i].offsetParent !== null && !buttons[i].disabled) {
                        return buttons[i];
                    }
                }
                return null;
            },
            //------------------------------------------------------------------------------------------------------
            // "Test Another Vcsel" when it is on the test page, else null.
            autoNextVcselButton: function() {
                if(!this.$route || this.$route.path !== '/select-mode') {
                    return null;
                }
                return this.findTestAnotherVcselButton();
            },
            //------------------------------------------------------------------------------------------------------
            // On each camera reading, once the test is done ("Test Another Vcsel" showing):
            // light out -> VCSEL removed (clear camera banner, button stays); light back -> press the
            // button. Manual TLAs never press it: the operator presses the button or Enter.
            syncAutoNextVcsel: function(measurement) {
                var state = this.vcselAutoNext;
                var button = this.autoNextVcselButton();
                if(!button) {
                    state.phase = 'idle';
                    state.count = 0;
                    return;
                }

                var manual = this.vcselAcquiredMode() === 'Manual';
                var hasLight = !!measurement && measurement.brightness > 0 && measurement.area > 0;

                if(state.phase === 'idle') {
                    state.phase = 'waitRemove';
                    state.count = 0;
                    this.vcselCameraStatus = manual ? 'Remove the VCSEL, then press Enter to test the next one' : 'Remove the VCSEL to test the next one';
                }

                if(state.phase === 'waitRemove') {
                    state.count = hasLight ? 0 : state.count + 1;
                    if(state.count >= VCSEL_SPOT_READINGS) {
                        state.phase = 'waitInsert';
                        state.count = 0;
                        this.clearVcselCameraSavedMessage();
                        this.vcselCameraStatus = manual ? 'VCSEL removed: insert the next one and press Enter' : 'VCSEL removed: insert the next one';
                    }
                    return;
                }

                if(state.phase === 'waitInsert' && !manual) {
                    state.count = hasLight ? state.count + 1 : 0;
                    if(state.count >= VCSEL_SPOT_READINGS) {
                        state.phase = 'started';
                        state.count = 0;
                        this.vcselCameraStatus = 'New VCSEL detected: starting calibration';
                        button.click();
                    }
                }
            },
            //------------------------------------------------------------------------------------------------------
            // 'Manual' when the selected TLA is a manual one (e.g. Manual-Set), otherwise 'Auto'
            vcselAcquiredMode: function() {
                var tla = null;
                try {
                    tla = store.get('selectedTLA');
                } catch (err) {
                    tla = null;
                }
                var name = tla && tla.tlaName ? String(tla.tlaName) : '';
                return /manual/i.test(name) ? 'Manual' : 'Auto';
            },
            //------------------------------------------------------------------------------------------------------
            useLocalVcselLotNumber: function(note) {
                this.vcselLotNumber = this.vcselSettings.lot_number;
                this.vcselLotNote = note || '';
                return this.vcselLotNumber;
            },
            //------------------------------------------------------------------------------------------------------
            useVcselLotNumber: function(lotNumber) {
                this.vcselLotNumber = String(lotNumber).trim();
                this.vcselLotNote = '';
                return this.vcselLotNumber;
            },
            //------------------------------------------------------------------------------------------------------
            captureVcselCameraResult: function(resultText) {
                if(this.vcselCamera) {
                    this.vcselCamera.captureSerialResult(resultText);
                }
            },
            //------------------------------------------------------------------------------------------------------
            saveCameraTestingMeasurement: function(measurement) {
                var self = this;
                var connectionInst = new serverRequest(CFG_DATA_SERVICE_URL);

                connectionInst.postToServer({
                    mode: 'saveCameraTesting',
                    timestamp: measurement.timestamp,
                    brightness: measurement.brightness,
                    area: measurement.area,
                    lot_number: measurement.lot_number,
                    serial_number: measurement.serial_number,
                    acquired: measurement.acquired || 'Auto',
                    tester_name: self.testerName,
                    logged_in_user_id: self.currentUserId,
                    logged_in_username: self.currentUser
                }, 'camera-testing/').then(function(response) {
                    if(response && response.success) {
                        if(measurement.passed !== false) {
                            self.setVcselCameraSavedMessage('Camera results saved to dashboard for serial ' + measurement.serial_number);
                        }
                    } else {
                        self.vcselCameraStatus = response && response.error ? response.error : 'Camera data save failed';
                    }
                }, function() {
                    self.vcselCameraStatus = 'Cannot save camera data to server';
                });
            },
            //------------------------------------------------------------------------------------------------------
            setVcselCameraSavedMessage: function(message) {
                var self = this;
                // Stays up (green banner) until the next test starts
                self.vcselCameraSavedMessage = message;
                if(self.vcselCameraSavedMessageTimer) {
                    clearTimeout(self.vcselCameraSavedMessageTimer);
                    self.vcselCameraSavedMessageTimer = null;
                }
            },
            //------------------------------------------------------------------------------------------------------
            clearVcselCameraSavedMessage: function() {
                this.vcselCameraSavedMessage = '';
                this.vcselCameraNotSavedMessage = '';
                if(this.vcselCameraSavedMessageTimer) {
                    clearTimeout(this.vcselCameraSavedMessageTimer);
                    this.vcselCameraSavedMessageTimer = null;
                }
            },

            //------------------------------------------------------------------------------------------------------
        }
    }).$mount('#app');
});
