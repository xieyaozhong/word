/*
 * 文房 Wenfang — 簡報（PowerPoint）觸控編輯器的編輯功能。取代 presentationeditor/mobile/src/lib/patch.jsx。
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';
import { AddCommentController, EditCommentController } from '../../../../common/mobile/lib/controller/collaboration/Comments';
import { clipboard, getEditAdd, getUndoRedo, icon, initFonts, initTableTemplates, initThemeColors, last, layout, on, openPanel, updateChartStyles } from './wenfang';

const EditorUIController = () => null;

EditorUIController.isSupportEditFeature = () => true;
EditorUIController.getUndoRedo = getUndoRedo;
EditorUIController.getToolbarOptions = getEditAdd;
EditorUIController.initThemeColors = initThemeColors;
EditorUIController.initFonts = initFonts;
EditorUIController.initTableTemplates = initTableTemplates;
EditorUIController.updateChartStyles = updateChartStyles;

EditorUIController.initEditorStyles = store => {
    on('asc_onInitEditorStyles', ([builtIn, own]) => store.addArrayThemes([
        // 內建佈景主題的縮圖在同一張長圖裡，每張高 40
        ...(builtIn ?? []).map((theme, index) => ({ themeId: theme.get_Index(), offsety: index * 40 })),
        ...(own ?? []).map(theme => ({ themeId: theme.get_Index(), offsety: 0, imageUrl: theme.get_Image() }))
    ]));
    on('asc_onUpdateThemeIndex', index => store.changeSlideThemeIndex(index));
    on('asc_onUpdateLayout', layouts => store.addArrayLayouts(layouts));
};

EditorUIController.initFocusObjects = store => {
    const is = name => type => type === Asc.c_oAscTypeSelectElement[name];
    const get = name => () => last(store._focusObjects, is(name));
    const unlocked = value => !value?.get_Locked?.();

    store.intf = {
        getSlideObject: get('Slide'),
        getParagraphObject: get('Paragraph'),
        getShapeObject: get('Shape'),
        getImageObject: get('Image'),
        getTableObject: get('Table'),
        getChartObject: get('Chart'),
        getLinkObject: get('Hyperlink'),

        filterFocusObjects: () => {
            const found = new Set();
            for (const object of store._focusObjects) {
                const type = object.get_ObjectType();
                const value = object.get_ObjectValue();
                if (is('Slide')(type)) {
                    if (!(value.get_LockLayout() || value.get_LockBackground() || value.get_LockTransition() || value.get_LockTiming())) found.add('slide');
                } else if (!unlocked(value)) {
                    continue;
                } else if (is('Paragraph')(type)) found.add('text');
                else if (is('Table')(type)) found.add('text').add('table');
                else if (is('Image')(type)) found.add('image');
                else if (is('Chart')(type)) found.add('chart');
                else if (is('Shape')(type)) found.add('text').add('shape');
                else if (is('Hyperlink')(type)) found.add('hyperlink');
            }
            if (found.has('chart')) found.delete('shape');
            if (found.has('image') || found.has('chart')) found.delete('text');
            return [...found];
        }
    };

    on('asc_onFocusObject', objects => store.resetFocusObjects(objects));

    // 放映結束後，引擎會自己打開投影片下方的備註欄。手機沒有地方放，收起來。
    const hideNotes = () => setTimeout(() => Common.EditorApi.get()?.asc_ShowNotes(false));
    on('asc_onEndDemonstration', hideNotes);
    window.addEventListener('resize', hideNotes);
};

EditorUIController.getEditCommentControllers = () => [
    <AddCommentController key="add-comment" />,
    <EditCommentController key="edit-comment" />
];

EditorUIController.ContextMenu = {
    mapMenuItems: controller => {
        const { t, isDisconnected, isVersionHistoryMode, canCopy, canViewComments, canComments } = controller.props;
        const caption = (name, event) => ({ caption: t(`ContextMenu.${name}`), event });
        const api = Common.EditorApi.get();
        const stack = api.getSelectedElements();
        const type = Asc.c_oAscTypeSelectElement;
        const get = name => last(stack, kind => kind === type[name]);

        const text = get('Paragraph');
        const table = get('Table');
        const link = get('Hyperlink');
        const slide = get('Slide');
        const objects = [table, get('Image'), get('Chart'), get('Shape')].filter(Boolean);
        const something = text || objects.length > 0;
        const locked = [text, ...objects].some(value => value?.get_Locked?.());
        const selected = api.can_CopyCut();
        const editable = !isDisconnected && !isVersionHistoryMode && !locked;

        const icons = [
            editable && selected && canCopy !== false && icon('cut'),
            selected && canCopy !== false && icon('copy'),
            editable && icon('paste')
        ].filter(Boolean);

        return layout(controller, icons, [
            controller.isComments && canViewComments && caption('menuViewComment', 'viewcomment'),
            link && caption('menuOpenLink', 'openlink'),
            editable && (something || slide) && caption('menuEdit', 'edit'),
            editable && something && selected && caption('menuDelete', 'delete'),
            editable && !something && slide && caption('menuDuplicate', 'duplicateslide'),
            editable && !something && slide && api.getCountPages() > 1 && caption('menuDelete', 'deleteslide'),
            editable && link && caption('menuEditLink', 'editlink'),
            editable && !link && text && api.can_AddHyperlink() !== false && caption('menuAddLink', 'addlink'),
            editable && canComments && !get('Chart') && api.can_AddQuotedComment() !== false && caption('menuAddComment', 'addcomment'),
            editable && table && api.CheckBeforeMergeCells() && caption('menuMerge', 'merge'),
            editable && table && api.CheckBeforeSplitCells() && caption('menuSplit', 'split'),
            editable && table && caption('menuDeleteTable', 'deletetable')
        ]);
    },

    handleMenuItemClick: (controller, action) => {
        const api = Common.EditorApi.get();
        switch (action) {
            case 'cut': clipboard(controller, action, () => api.Cut()); break;
            case 'copy': clipboard(controller, action, () => api.Copy()); break;
            case 'paste': clipboard(controller, action, () => api.Paste()); break;
            case 'edit': openPanel(controller, 'edit'); break;
            case 'delete': api.asc_Remove(); break;
            case 'duplicateslide': api.DublicateSlide(); break;
            case 'deleteslide': api.DeleteSlide(); break;
            case 'addlink': openPanel(controller, 'add-link'); break;
            case 'editlink': openPanel(controller, 'edit-link'); break;
            case 'addcomment': Common.Notifications.trigger('addcomment'); break;
            case 'merge': api.MergeCells(); break;
            case 'split': controller.showSplitModal(); break;
            case 'deletetable': api.remTable(); break;
            default: return false; // 其餘由原本的程式處理
        }
        return true;
    }
};

export default EditorUIController;
