package io.nexus400.nativeibmi;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;

/** An IBM i profile and its password, which comes from the environment or from a file such as a mounted secret. */
record SignOn(String user, String password) {

    static SignOn of(String user, String password, String passwordFile) {
        if (passwordFile == null || passwordFile.isBlank()) {
            return new SignOn(user, password);
        }
        if (password != null && !password.isBlank()) {
            throw new IllegalArgumentException("Set either the password of the IBM i profile or its password file, not both");
        }
        try {
            // Editors and echo end a file with a line break that is not part of the password.
            return new SignOn(user, Files.readString(Path.of(passwordFile)).strip());
        } catch (IOException unreadable) {
            throw new UncheckedIOException("The password file of the IBM i profile cannot be read", unreadable);
        }
    }

    @Override
    public String toString() {
        return "SignOn[***]";
    }
}
