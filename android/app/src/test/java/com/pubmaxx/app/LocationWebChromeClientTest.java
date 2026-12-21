package com.pubmaxx.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class LocationWebChromeClientTest {

    private final LocationWebChromeClient.Question question = new LocationWebChromeClient.Question();

    @Test
    public void asksOnceWhenOnlyApproximateLocationIsAllowed() {
        assertFalse(question.isAnswered(true));
        assertTrue(question.isAnswered(true));
        assertTrue(question.isAnswered(true));
    }

    @Test
    public void leavesARefusalToAndroid() {
        assertFalse(question.isAnswered(false));
        assertFalse(question.isAnswered(false));
    }
}
