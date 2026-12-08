// This file is required by the index.html file and will
// be executed in the renderer process for that window.
// All of the Node.js APIs are available in this process.
const {electron} = require('electron');
const { ipcRenderer } =require('electron');


var FormData = require('form-data');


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
            vcselLotNumber: '',          // lot of that serial (earlier test, else admin lot)
            vcselLotNote: '',            // shown instead of / beside the lot: 'looking up', 'new serial', 'server unavailable'
            vcselLotNumberError: '',
            // Set by an admin in the dashboard (Camera Testing > Camera Settings), same for every user.
            // lot_number there is only for serials that never had a lot.
            vcselSettings: {
                lot_number: '',
                brightness_min: 159,
                brightness_max: 220,
                area_min: 599,
                area_max: 4500,
                source: 'default'
            },
            // Shown when a new serial has no lot (no earlier test and no admin lot)
            vcselLotPrompt: {
                visible: false,
                serial: '',
                value: '',
                message: '',
                resolve: null
            },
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
                this.cancelVcselLotPrompt();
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
                        onSaved: function(serial) {
                            self.vcselCameraNotSavedMessage = '';
                            self.setVcselCameraSavedMessage('Saved Serial ' + serial);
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
                        },
                        onSaveMeasurement: function(measurement) {
                            self.saveCameraTestingMeasurement(measurement);
                        },
                        resolveLotNumber: function(serial) {
                            return self.resolveVcselLotNumber(serial);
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
            armVcselCamera: function() {
                this.clearVcselCameraSavedMessage();
                // New test (Start, Next, Retry, Test Another Vcsel): fresh serial/lot and latest server settings
                this.vcselSerialNumber = '';
                this.vcselLotNumber = '';
                this.vcselLotNote = '';
                this.loadVcselCameraSettings();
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
            applyVcselCameraSettings: function(settings) {
                if(!settings) {
                    return;
                }

                var merged = Object.assign({}, this.vcselSettings, settings);
                ['brightness_min', 'brightness_max', 'area_min', 'area_max'].forEach(function(key) {
                    merged[key] = Number(merged[key]);
                });
                merged.lot_number = String(merged.lot_number || '').trim();

                this.vcselSettings = merged;

                if(this.vcselCamera) {
                    this.vcselCamera.setLimits(merged);
                }
            },
            //------------------------------------------------------------------------------------------------------
            loadVcselCameraSettings: function() {
                var self = this;
                var cacheKey = 'vcselCameraSettings';

                // Use the last settings we got right away (works offline), then refresh from the server.
                try {
                    var cached = localStorage.getItem(cacheKey);
                    if(cached) {
                        self.applyVcselCameraSettings(JSON.parse(cached));
                    }
                } catch (err) {
                    console.warn('Ignoring bad cached VCSEL settings:', err);
                }

                var connectionInst = new serverRequest(CFG_DATA_SERVICE_URL);
                return connectionInst.postToServer({
                    mode: 'getCameraSettings'
                }, 'camera-testing/').then(function(response) {
                    if(response && response.success && response.data) {
                        self.applyVcselCameraSettings(response.data);
                        localStorage.setItem(cacheKey, JSON.stringify(response.data));
                    }
                    return self.vcselSettings;
                }, function() {
                    console.warn('Cannot load VCSEL camera settings; using ' + (self.vcselSettings.source || 'default') + ' values');
                    return self.vcselSettings;
                });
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
                    if(response && response.success) {
                        self.vcselLotNumber = String(response.lot_number || '').trim();
                        self.vcselLotNote = response.found ? '' : (self.vcselLotNumber ? 'new serial' : 'new serial, no lot set');
                    } else {
                        self.vcselLotNote = 'server unavailable';
                    }
                }, function() {
                    if(self.vcselSerialNumber === serial && !self.vcselLotNumber) {
                        self.vcselLotNote = 'server unavailable';
                    }
                });
            },
            //------------------------------------------------------------------------------------------------------
            // Lot for a captured serial: the lot of an earlier test of the same serial (any user),
            // else the admin's lot, else ask the operator. Resolves to null if the operator cancels.
            resolveVcselLotNumber: function(serial) {
                var self = this;
                self.vcselSerialNumber = serial;
                var connectionInst = new serverRequest(CFG_DATA_SERVICE_URL);

                return connectionInst.postToServer({
                    mode: 'getLotForSerial',
                    serial_number: serial
                }, 'camera-testing/').then(function(response) {
                    if(response && response.success && response.lot_number) {
                        return self.useVcselLotNumber(response.lot_number);
                    }
                    if(response && response.success) {
                        return self.askVcselLotNumber(serial, 'Serial ' + serial + ' has never been tested and no lot is set in the dashboard. Enter the lot number:');
                    }
                    return self.askVcselLotNumber(serial, 'Could not look up serial ' + serial + ' (' + (response && response.error ? response.error : 'server error') + '). Enter the lot number:');
                }, function() {
                    return self.askVcselLotNumber(serial, 'Cannot reach the server to look up serial ' + serial + '. Enter the lot number:');
                });
            },
            //------------------------------------------------------------------------------------------------------
            useVcselLotNumber: function(lotNumber) {
                this.vcselLotNumber = String(lotNumber).trim();
                this.vcselLotNote = '';
                return this.vcselLotNumber;
            },
            //------------------------------------------------------------------------------------------------------
            askVcselLotNumber: function(serial, message) {
                var self = this;
                self.cancelVcselLotPrompt();
                return new Promise(function(resolve) {
                    self.vcselLotPrompt = {
                        visible: true,
                        serial: serial,
                        value: localStorage.getItem('vcselLastEnteredLot') || '',
                        message: message,
                        resolve: resolve
                    };
                    setTimeout(function() {
                        var input = document.getElementById('vcselLotPromptInput');
                        if(input) {
                            input.focus();
                            input.select();
                        }
                    }, 50);
                });
            },
            //------------------------------------------------------------------------------------------------------
            submitVcselLotPrompt: function() {
                var lotNumber = String(this.vcselLotPrompt.value || '').trim();
                if(!lotNumber) {
                    this.vcselLotPrompt.message = 'Please enter a lot number for serial ' + this.vcselLotPrompt.serial + '.';
                    return;
                }
                if(lotNumber.length > 50) {
                    this.vcselLotPrompt.message = 'Lot number must be 50 characters or less.';
                    return;
                }
                localStorage.setItem('vcselLastEnteredLot', lotNumber);
                var resolve = this.vcselLotPrompt.resolve;
                this.vcselLotPrompt = { visible: false, serial: '', value: '', message: '', resolve: null };
                if(resolve) {
                    resolve(this.useVcselLotNumber(lotNumber));
                }
            },
            //------------------------------------------------------------------------------------------------------
            cancelVcselLotPrompt: function() {
                var resolve = this.vcselLotPrompt.resolve;
                this.vcselLotPrompt = { visible: false, serial: '', value: '', message: '', resolve: null };
                if(resolve) {
                    resolve(null);
                }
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
                        self.setVcselCameraSavedMessage('Saved Serial ' + measurement.serial_number + ' to dashboard');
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
                self.vcselCameraSavedMessage = message;
                if(self.vcselCameraSavedMessageTimer) {
                    clearTimeout(self.vcselCameraSavedMessageTimer);
                }
                self.vcselCameraSavedMessageTimer = setTimeout(function() {
                    self.vcselCameraSavedMessage = '';
                    self.vcselCameraSavedMessageTimer = null;
                }, 3000);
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
