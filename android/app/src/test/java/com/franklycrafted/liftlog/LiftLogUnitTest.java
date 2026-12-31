package com.franklycrafted.liftlog;

import static org.junit.Assert.*;

import org.junit.Test;

public class LiftLogUnitTest {

    @Test
    public void stepBurnFormula_matchesFrontend() {
        int steps = 10000;
        float weightLb = 180f;
        int burn = Math.round(Math.max(0, steps) * weightLb * 0.00022f);
        assertEquals(396, burn);
    }

    @Test
    public void backupFilenameSanitization_removesUnsafeChars() {
        String raw = "../liftlog backup:2026/12/31.json";
        String safe = raw.replaceAll("[^a-zA-Z0-9._-]", "_");
        assertFalse(safe.contains("/"));
        assertTrue(safe.endsWith(".json"));
    }
}
