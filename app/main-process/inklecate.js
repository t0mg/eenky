const child_process = require('child_process');
const spawn = child_process.spawn;
const fs = require('fs');
const path = require("path");
const electron = require('electron');
const ipc = electron.ipcMain;
const mkdirp = require('mkdirp');

const inklecateNames = {
    "darwin": "inklecate_mac",
    "win32":  "inklecate_win.exe",
    "linux": "inklecate_linux"
};

let inklecatePath;
if (electron.app.isPackaged) {
    inklecatePath = path.join(process.resourcesPath, 'ink', inklecateNames[process.platform]);
} else {
    inklecatePath = path.join(__dirname, 'ink', inklecateNames[process.platform]);
}

var tempInkPath;
if (process.platform == "darwin" || process.platform == "linux") {
    tempInkPath = process.env.TMPDIR ? path.join(process.env.TMPDIR, "inky_compile") : "/tmp/inky_compile";
} else {
    tempInkPath = path.join(process.env.temp, "inky_compile")
}

var sessions = {};

function getParentTraversalDepth(relPath) {
    if (!relPath) return 0;
    let depth = 0;
    let minDepth = 0;
    for (const seg of String(relPath).split(/[\\/]+/)) {
        if (!seg || seg === '.') continue;
        if (seg === '..') {
            depth -= 1;
            if (depth < minDepth) minDepth = depth;
        } else {
            depth += 1;
        }
    }
    return -minDepth;
}

function getStagingRoot(uniqueDirPath, compileInstruction) {
    let maxUp = getParentTraversalDepth(compileInstruction.mainName);
    if (compileInstruction.updatedFiles) {
        for (const relativePath in compileInstruction.updatedFiles) {
            const up = getParentTraversalDepth(relativePath);
            if (up > maxUp) maxUp = up;
        }
    }
    if (maxUp === 0) return uniqueDirPath;
    return path.join(uniqueDirPath, ...Array(maxUp).fill('_'));
}

function compile(compileInstruction, requester) {

    var sessionId = compileInstruction.sessionId;

    console.log(`Launching inklecate for session id '${sessionId}'`);

    var uniqueDirPath = path.join(tempInkPath, compileInstruction.namespace);
    var stagingRoot = getStagingRoot(uniqueDirPath, compileInstruction);
    var resolvedUniqueDir = path.resolve(uniqueDirPath);
    var mainInkPath;
    var injectedSeedLine = false;

    try {
        mkdirp.sync(stagingRoot);

        // Write out updated files
        for(var relativePath in compileInstruction.updatedFiles) {
            var normalizedRelPath = relativePath.replace(/\\/g, '/');
            var fullInkPath = path.resolve(stagingRoot, normalizedRelPath);
            if (fullInkPath !== resolvedUniqueDir && !fullInkPath.startsWith(resolvedUniqueDir + path.sep)) {
                throw new Error(`Refusing to write include outside compile directory: ${relativePath}`);
            }
            var inkFileContent = compileInstruction.updatedFiles[relativePath];

            mkdirp.sync(path.dirname(fullInkPath));
            fs.writeFileSync(fullInkPath, inkFileContent);
        }

        mainInkPath = path.resolve(stagingRoot, compileInstruction.mainName.replace(/\\/g, '/'));

        if (compileInstruction.play && compileInstruction.seed !== undefined && compileInstruction.seed !== null) {
            var mainContent = (compileInstruction.updatedFiles && compileInstruction.updatedFiles[compileInstruction.mainName]) || fs.readFileSync(mainInkPath, 'utf8');
            fs.writeFileSync(mainInkPath, `~ SEED_RANDOM(${compileInstruction.seed})\n` + mainContent);
            injectedSeedLine = true;
        }
    } catch (err) {
        console.error(`Failed to stage ink files for session '${sessionId}':`, err);
        if (requester && !requester.isDestroyed()) {
            requester.send('play-story-unexpected-error', err.message || String(err), sessionId);
        }
        return;
    }

    var inklecateOptions = ["-ckj"];

    if( compileInstruction.play )
        inklecateOptions[0] += "p";

    var jsonExportPath = null;
    if( compileInstruction.export )  {
        inklecateOptions.push("-o");
        jsonExportPath = path.join(uniqueDirPath, `export_${sessionId}.json`);
        inklecateOptions.push(jsonExportPath);
    }

    if( compileInstruction.stats ) {
        inklecateOptions.push("-s");
    }

    inklecateOptions.push(mainInkPath);

    var inklecatePathToUse = inklecatePath;
    if( compileInstruction.inkJsCompatible ) {
        var inklecateName = path.basename(inklecatePath);
        var inklecateFolderName = path.dirname(inklecatePath);
        inklecatePathToUse = path.resolve(inklecateFolderName, "inkjs-compatible", inklecateName);
    }

    const playProcess = spawn(inklecatePathToUse, inklecateOptions, {
        "cwd": path.dirname(inklecatePathToUse),
        "env": {
            "MONO_BUNDLED_OPTIONS": "--debug"
        }
    });

    sessions[sessionId] = {
        process:playProcess,
        requesterWebContents: requester,
        stopped: false,
        ended: false,
        evaluatingExpression: false,
        justRequestedDebugSource: false,
        injectedSeedLine: injectedSeedLine,
        mainName: compileInstruction.mainName
    };
    var session = sessions[sessionId];

    playProcess.stderr.setEncoding('utf8');
    playProcess.stderr.on('data', (data) => {
        // Strip Byte order mark
        data = data.replace(/^\uFEFF/, '');
        if( data.length > 0 ) {
            requester.send('play-story-unexpected-error', data, sessionId);
        }
    });

    playProcess.stdin.setEncoding('utf8');
    playProcess.stdout.setEncoding('utf8');

    var inkErrors = [];

    var sendAnyErrors = () => {
        if( sessions[sessionId] && inkErrors.length > 0 ) {
            requester.send('play-generated-errors', inkErrors, sessionId);
            inkErrors = [];
        }
    };

    var onEndOfStory = (code) => {
        if( sessions[sessionId] && !sessions[sessionId].ended ) {
            sessions[sessionId].ended = true;

            sendAnyErrors();

            if( code == 0 || code === undefined ) {
                requester.send('inklecate-complete', sessionId, jsonExportPath);
            }
            else {
                requester.send('play-exit-due-to-error', code, sessionId);
            }
        }
    }

    var issueRegex = /^(ERROR|WARNING|RUNTIME ERROR|RUNTIME WARNING|TODO): ('([^']+)' )?(line (\d+):)?(.*)/;
    var debugSourceRegex = /^DebugSource: (line (\d+) of (.*)|Unknown source)/;

    var stdoutTextBuffer = "";
    playProcess.stdout.on('data', (text) => {

        // Strip Byte order mark
        text = text.replace(/^\uFEFF/, '');
        if( text.length == 0 ) return;

        stdoutTextBuffer += text;
        // end of transmission should always be a \n or }
        // if not, wait for more data.
        if(!["\n", "}"].includes(stdoutTextBuffer.substr(-1))){
            return;
        }

        var lines = stdoutTextBuffer.split('\n');
        stdoutTextBuffer = ""; //we have enough : clear the buffer.

        for(var i=0; i<lines.length; ++i) {
            var line = lines[i].trim();

            // Ignore blank lines
            if( line.length == 0 )
                continue;
            
            
            try {
                var jsonResponse = JSON.parse(line);
            } catch(err) {
                console.error("Failed to parse JSON response from inklecate: "+line);
                continue;
            }

            if( requester.isDestroyed() ) {
                break;
            }

            // Issues
            if( jsonResponse.issues !== undefined ) {
                for(let issue of jsonResponse.issues) {
                    let issueMatches = issue.match(issueRegex);
                    if(issueMatches === null){ //falback if regexp fails
                        inkErrors.push({
                            type: "RUNTIME ERROR",
                            filename: "",
                            lineNumber: 0,
                            message: issue
                        });
                        continue;
                    }
                    let msg = issueMatches[6].trim();
                    let issueFilename = issueMatches[3];
                    let lineNo = parseInt(issueMatches[5] || 0);
                    if (session.injectedSeedLine && issueFilename === session.mainName && lineNo > 0) {
                        lineNo = Math.max(1, lineNo - 1);
                    }
                    if( session.evaluatingExpression ) {
                        requester.send('play-evaluated-expression-error', msg, sessionId);
                    } else {
                        inkErrors.push({
                            type: issueMatches[1],
                            filename: issueFilename,
                            lineNumber: lineNo,
                            message: msg
                        });
                    }
                }

                requester.send('play-generated-errors', inkErrors, sessionId);
                inkErrors = [];
            }
            
            // Compile success?
            else if( jsonResponse["compile-success"] !== undefined ) {
                // Whether true or false, it's done
                requester.send('compile-complete', sessionId);
            }
            
            // Tags
            else if( jsonResponse.tags !== undefined ) {
                requester.send('play-generated-tags', jsonResponse.tags, sessionId);
            }

            // Choices
            else if ( jsonResponse.choices !== undefined ) {
                for(let i=0; i<jsonResponse.choices.length; i++) {
                    requester.send("play-generated-choice", {
                        number: (i+1),
                        choice: jsonResponse.choices[i]
                    }, sessionId);
                }
            }

            // Input prompt
            else if( jsonResponse.needInput ) {
                if( session.evaluatingExpression )
                    session.evaluatingExpression = false;
                // else if( session.justRequestedDebugSource )
                //     session.justRequestedDebugSource = false;
                else
                    requester.send('play-requires-input', sessionId);
            }
            
            // DebugSource and expression result
            else if( jsonResponse.cmdOutput !== undefined ) {

                let debugSourceMatches = jsonResponse.cmdOutput.match(debugSourceRegex);
                if( debugSourceMatches ) {
                    let lineNo = parseInt(debugSourceMatches[2]);
                    let srcFile = debugSourceMatches[3];
                    if (session.injectedSeedLine && srcFile === session.mainName && lineNo > 0) {
                        lineNo = Math.max(1, lineNo - 1);
                    }
                    requester.send('return-location-from-source', sessionId, {
                        lineNumber: lineNo,
                        filename: srcFile
                    });
                } else if( session.evaluatingExpression ) {
                    requester.send('play-evaluated-expression', jsonResponse.cmdOutput, sessionId);
                }
            }
            
            // Story text
            else if( jsonResponse.text !== undefined ) {
                requester.send('play-generated-text', jsonResponse.text, sessionId);
            }
            
            // End of story, but keep process running for debug source lookups
            else if( jsonResponse.end ) {
                onEndOfStory();
            }
            
            // Stats
            else if( jsonResponse.stats ) {
                requester.send('return-stats', jsonResponse.stats, sessionId);
            }

            continue;

        }

    })

    var processCloseExit = (code) => {

        if( !sessions[sessionId] ) {
            return;
        }

        var forceStoppedByPlayer = sessions[sessionId].stopped;
        if( !forceStoppedByPlayer ) {
            onEndOfStory(code);
        } else {
        }

        delete sessions[sessionId];

        console.log(` - Ended inklecate session id ${sessionId}`);
    };

    playProcess.on('error', (err) => {
        console.error(`Failed to spawn inklecate for session '${sessionId}':`, err);
        if (requester && !requester.isDestroyed()) {
            requester.send('play-story-unexpected-error', err.message || String(err), sessionId);
        }
        delete sessions[sessionId];
    });
    playProcess.on('close', processCloseExit);
    playProcess.on('exit', processCloseExit);
}

function stop(sessionId) {
    const processObj = sessions[sessionId];
    if( processObj ) {
        processObj.stopped = true;
        processObj.process.kill('SIGTERM');
        return true;
    } else {
        return false;
    }
}

function killSessions(optionalBrowserWindow) {
    for(var sessionId in sessions) {

        if( !optionalBrowserWindow || sessions[sessionId] &&
            sessions[sessionId].requesterWebContents == optionalBrowserWindow.webContents ) {
            stop(sessionId);
        }
    }
}


ipc.on("play-stop-ink", (event, sessionId) => {
    const requester = event.sender;
    if( stop(sessionId) )
        requester.send('play-story-stopped', sessionId);
});

ipc.on("play-continue-with-choice-number", (event, choiceNumber, sessionId) => {
    if( sessions[sessionId] ) {
        const playProcess = sessions[sessionId].process;
        if( playProcess )
            playProcess.stdin.write(""+choiceNumber+"\n");
    }
});

ipc.on("evaluate-expression", (event, expressionText, sessionId) => {
    var session = sessions[sessionId];
    if( session ) {
        if( session.process ) {
            session.evaluatingExpression = true;
            session.process.stdin.write(`"${expressionText}"\n`);
        }
    }
});

ipc.on("get-location-in-source", (event, offset, sessionId) => {
    if( sessions[sessionId] ) {
        const playProcess = sessions[sessionId].process;
        if( playProcess )
            playProcess.stdin.write("DebugSource("+offset+")\n");
    }
});

ipc.on("get-runtime-path-in-source", (event, runtimePath, sessionId) => {
    if( sessions[sessionId] ) {
        const playProcess = sessions[sessionId].process;
        if( playProcess )
            playProcess.stdin.write("DebugPath "+runtimePath+"\n");
    }
});



exports.Inklecate = {
    compile: compile,
    killSessions: killSessions
}
