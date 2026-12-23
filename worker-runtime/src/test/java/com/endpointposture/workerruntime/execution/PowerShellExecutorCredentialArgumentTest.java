package com.endpointposture.workerruntime.execution;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

class PowerShellExecutorCredentialArgumentTest {
    @Test
    void rejectsCredentialParameterNamesAndPowerShellAbbreviations() {
        for (String parameter : List.of("-U", "-User", "-Username", "-P", "-Pa", "-Pass", "-Password=canary",
                "-Pl", "-PlainPassword:canary", "-CommonCredPath", "/COMM:path")) {
            assertThrows(IllegalArgumentException.class,
                    () -> PowerShellExecutor.rejectCredentialOverrides(List.of(parameter)), parameter);
        }
    }

    @Test
    void preservesNonCredentialParametersThatShareInitialLetters() {
        for (String parameter : List.of("-Path", "C:\\ProgramData\\reports", "-PostureServer",
                "https://backend.example/api", "-PolicyVersion", "3", "-ComputerName", "endpoint01.example")) {
            assertDoesNotThrow(() -> PowerShellExecutor.rejectCredentialOverrides(List.of(parameter)), parameter);
        }
    }
}
