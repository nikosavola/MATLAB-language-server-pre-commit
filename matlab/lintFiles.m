function lintFiles(varargin)
%LINTFILES Report MATLAB Code Analyzer issues for CI.
%   lintFiles() checks all .m files under the current folder.
%   lintFiles(file1, file2, ...) checks only the given files.
%
%   For use with matlab-actions/run-command, not the local pre-commit hooks:
%   uses codeIssues instead of the language server so it can run under
%   MATLAB's public-project batch license. Requires R2022b or later. Covers
%   matlab-diagnostics and matlab-quickfix; no equivalent for matlab-format,
%   since MATLAB's formatter is only exposed through the language server.

    files = string(varargin);
    if isempty(files)
        found = dir(fullfile(pwd, '**', '*.m'));
        files = string(fullfile({found.folder}, {found.name}));
    end

    if isempty(files)
        disp('No files to check.');
        return
    end

    issues = codeIssues(files).Issues;

    for i = 1:height(issues)
        row = issues(i, :);
        severity = char(row.Severity);
        severity(1) = upper(severity(1));
        fixNote = "";
        if row.Fixability == "auto"
            fixNote = " (fix available)";
        end
        fprintf('%s:%d:%d: %s: %s%s\n', row.FullFilename, row.LineStart, row.ColumnStart, severity, row.Description, fixNote);
    end

    if height(issues) > 0
        exit(1);
    end
end
